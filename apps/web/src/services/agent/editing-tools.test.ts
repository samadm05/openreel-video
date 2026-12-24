import { beforeEach, describe, expect, it } from "vitest";
import { runTurn, type AgentEvent, type LLMClient, type ToolResult } from "@openreel/agent";
import { createPortableEdit, VIDEO_EDIT_PARAM_SCHEMAS } from "@openreel/core/editing/portable-project";
import type { Project } from "@openreel/core";
import type { EditSchema } from "@openreel/core/editing/safe-json";
import { useProjectStore } from "../../stores/project-store";
import { EditingSession } from "./editing-session";
import { editingToolDefs, executeEditingTool, EDITING_SYSTEM } from "./editing-tools";

function data(result: ToolResult): Record<string, unknown> {
  expect(result.ok, result.error?.message).toBe(true);
  return result.data as Record<string, unknown>;
}

function mediaTrack(project: Pick<Project, "timeline">) {
  return project.timeline.tracks.find((track) => track.clips.some((clip) => clip.mediaId === "source-video"))!;
}

async function addFixtureClip(session: EditingSession) {
  const { trackId } = data(await executeEditingTool("add_track", { trackType: "video" }, session));
  const { clipId } = data(await executeEditingTool("add_clip", { trackId, mediaId: "source-video", startTime: 0 }, session));
  return { trackId, clipId };
}

describe("browser AI media and effect tools", () => {
  beforeEach(() => {
    useProjectStore.getState().createNewProject("Media edits");
    const { project } = useProjectStore.getState();
    useProjectStore.setState({ project: { ...project, mediaLibrary: { items: [{
      id: "source-video", name: "source.mp4", type: "video", blob: new Blob(["fixture"]),
      fileHandle: null, thumbnailUrl: null, waveformData: null,
      metadata: { duration: 10, width: 640, height: 360, frameRate: 24, codec: "avc", sampleRate: 48000, channels: 2, fileSize: 7 },
    }] } } });
  });

  it.each(["openai", "anthropic"] as const)("advertises actual effect keys and ranges to %s", (provider) => {
    type Definition = { name: string; description: string; parameters: EditSchema; input_schema: EditSchema };
    const tools = editingToolDefs(provider).map((definition) => provider === "openai" ? (definition as { function: Definition }).function : definition as Definition);
    const [add, update] = ["add_video_effect", "update_video_effect"].map((name) => tools.find((definition) => definition.name === name)!);
    // Every key of every effect with its range is listed once, and the other tool points to that list.
    for (const [type, schema] of Object.entries(VIDEO_EDIT_PARAM_SCHEMAS)) for (const key of Object.keys(schema.properties ?? {})) expect(add.description).toMatch(new RegExp(`\\b${type}: [^;]*\\b${key} \\(`));
    expect(add.description).toContain("vignette: amount (0..1)");
    expect(add.description).toContain("type (gaussian | box | motion)");
    expect(update.description).toContain("as listed in add_video_effect");
    for (const tool of [add, update]) {
      const { params } = (provider === "openai" ? tool.parameters : tool.input_schema).properties!;
      expect(params).toMatchObject({ type: "object", description: expect.stringContaining("add_video_effect") });
      expect(tool.description).not.toContain("list_motion_shaders");
    }
    expect(EDITING_SYSTEM).toContain("mediaId is not a clipId");
  });

  it("shows models no limits that local servers cannot turn into a grammar, and stays small", () => {
    const shown = JSON.stringify(editingToolDefs("openai"));
    for (const keyword of ["pattern", "maxLength", "maxItems"]) expect(shown).not.toContain(`"${keyword}":`);
    expect(shown).toContain('"additionalProperties":false');
    // Sent with every request: about 17,000 tokens. It was 150,000 characters before the lists were merged.
    expect(shown.length).toBeLessThan(75_000);
  });

  it.each([["list_clip", "list_clips"], ["split_clips", "split_clip"], ["make_coffee", null]])("suggests the real tool for %s", async (called, meant) => {
    const session = new EditingSession(); session.beginTransaction();
    const { error } = await executeEditingTool(called, {}, session);
    expect(error?.message).toBe(`There is no tool called ${called}.${meant ? ` Did you mean ${meant}?` : ""}`);
  });

  it("lists every clip and title with its track, and gives a new sequence's tracks with it", async () => {
    const session = new EditingSession(); session.beginTransaction();
    const { clipId, trackId } = await addFixtureClip(session);
    const made = data(await executeEditingTool("create_text_clip", { clip: { text: "Hello", startTime: 1, duration: 2 } }, session));
    type Row = { trackId: string; clips: { clipId: string }[] };
    const rows = data(await executeEditingTool("list_tracks", {}, session)) as unknown as Row[];
    expect(rows.find((row) => row.trackId === trackId)?.clips).toEqual([expect.objectContaining({ clipId, name: "source.mp4", startTime: 0 })]);
    expect(rows.flatMap((row) => row.clips)).toContainEqual({ clipId: made.id ?? made.clipId, text: "Hello", startTime: 1, endTime: 3 });
    const created = data(await executeEditingTool("create_sequence", { name: "Second" }, session));
    expect((created.tracks as Row[]).length).toBeGreaterThan(0);
    expect((created.tracks as Row[]).map((row) => row.trackId)).toEqual(session.getProject().timeline.tracks.map((track) => track.id));
  });

  it("restyles and moves a title in one call, keeps the rest, and says where it is", async () => {
    const session = new EditingSession(); session.beginTransaction();
    const made = data(await executeEditingTool("create_text_clip", { clip: { text: "Hello", startTime: 2, duration: 2, style: { color: "#ffff00", fontSize: 40 } } }, session));
    const clipId = made.id ?? made.clipId;
    const result = await executeEditingTool("update_text_clip", { clipId, updates: { startTime: 3, style: { color: "#ff0000" } } }, session);
    expect(result).toMatchObject({ ok: true, summary: expect.stringMatching(/^Text overlay updated\. It shows from 3 to 5 s of a 5 s video\./) });
    expect(session.getProject().textClips![0]).toMatchObject({ text: "Hello", startTime: 3, duration: 2, style: { color: "#ff0000", fontSize: 40 } });
    expect((await executeEditingTool("update_text_clip", { clipId: "nope", updates: { duration: 1 } }, session)).error?.message).toContain(String(clipId));
  });

  it("says whether a delete left a gap, and closes it when asked", async () => {
    const session = new EditingSession(); session.beginTransaction();
    const { clipId, trackId } = await addFixtureClip(session);
    const split = await executeEditingTool("split_clip", { clipId, time: 2 }, session);
    expect(split.summary).toMatch(/^Split into 0 to 2 s and 2 to [\d.]+ s\.$/);
    const [first, second] = data(split).clipIds as unknown as string[];
    const start = () => session.getProject().timeline.tracks.find((track) => track.id === trackId)!.clips.map((clip) => [clip.id, clip.startTime, clip.inPoint]);
    const undo = session.checkpoint();

    const left = await executeEditingTool("remove_clip", { clipId: first }, session);
    expect(left.summary).toContain("That stretch is now empty: the next clip still starts at 2 s.");
    expect(left.data).toMatchObject({ gapLeft: true, nextClipId: second, nextStartTime: 2 });
    expect(start()).toEqual([[second, 2, 2]]);

    undo();
    const closed = await executeEditingTool("remove_clip", { clipId: first, closeGap: true }, session);
    expect(closed.summary).toContain("The next clip now starts at 0 s.");
    const { duration } = session.getProject().timeline;
    expect(closed.summary).toContain(`so the timeline is ${duration} s long.`);
    expect(duration).toBe(Number(split.summary.match(/([\d.]+) s\.$/)![1]) - 2);
    expect(start()).toEqual([[second, 0, 2]]);
    expect((await executeEditingTool("move_clip", { clipId: second, startTime: 1 }, session)).summary).toMatch(/^The clip now runs from 1 to .* There is now no picture from 0 to 1 s\.$/);
    expect((await executeEditingTool("move_clip", { clipId: second, startTime: 0 }, session)).summary).not.toContain("no picture");
  });

  it("accepts an ID that a model wrote with quotes or spaces in it, and leaves text alone", async () => {
    const session = new EditingSession(); session.beginTransaction();
    const { clipId } = await addFixtureClip(session);
    const pieces = data(await executeEditingTool("split_clip", { clipId: ` "${clipId}"\n`, time: 4 }, session)).clipIds;
    expect(pieces).toHaveLength(2);
    const made = data(await executeEditingTool("create_text_clip", { clip: { text: ' "Hello" ', startTime: 0, duration: 1 } }, session));
    expect(session.getProject().textClips!.find((text) => text.id === (made.id ?? made.clipId))!.text).toBe(' "Hello" ');
    expect(await executeEditingTool("split_clip", { clipId: "no\"pe", time: 4 }, session)).toMatchObject({ ok: false });
  });

  it("never leaves two clips on top of each other, and moves the rest along when asked", async () => {
    const session = new EditingSession(); session.beginTransaction();
    const { clipId, trackId } = await addFixtureClip(session);
    const [first, second] = data(await executeEditingTool("split_clip", { clipId, time: 4 }, session)).clipIds as unknown as string[];
    await executeEditingTool("trim_clip", { clipId: first, outPoint: 3, ripple: true }, session);
    const spans = () => session.getProject().timeline.tracks.find((track) => track.id === trackId)!.clips.map((clip) => [clip.id, clip.startTime, clip.duration]);
    expect(spans()).toEqual([[first, 0, 3], [second, 3, 6]]);

    for (const [tool, args] of [["trim_clip", { clipId: first, outPoint: 5 }], ["set_clip_speed", { clipId: first, speed: 0.5 }], ["move_clip", { clipId: second, startTime: 1 }], ["add_clip", { trackId, mediaId: "source-video", startTime: 2 }]] as const) {
      const refused = await executeEditingTool(tool, args, session);
      expect(refused, tool).toMatchObject({ ok: false, error: { unchanged: true, message: expect.stringMatching(/^Two clips on .* would overlap by [\d.]+ s/) } });
      expect(refused.error!.hint).toContain({ trim_clip: "ripple: true", set_clip_speed: "slowing it down" }[tool as string] ?? "another track");
      expect(spans()).toEqual([[first, 0, 3], [second, 3, 6]]);
    }
    const longer = await executeEditingTool("trim_clip", { clipId: first, outPoint: 5, ripple: true }, session);
    expect(longer.summary).toMatch(/^The clip now runs from 0 to 5 s on .*\. The video is now 11 s long\.$/);
    expect(spans()).toEqual([[first, 0, 5], [second, 5, 6]]);
  });

  it("refuses to close a gap that would cut into another track, and changes nothing", async () => {
    const session = new EditingSession(); session.beginTransaction();
    const { clipId } = await addFixtureClip(session);
    const [first] = data(await executeEditingTool("split_clip", { clipId, time: 2 }, session)).clipIds as unknown as string[];
    await executeEditingTool("create_text_clip", { clip: { text: "Hello", startTime: 1, duration: 3 } }, session);
    const before = createPortableEdit(session.getProject());
    const result = await executeEditingTool("remove_clip", { clipId: first, closeGap: true }, session);
    expect(result).toMatchObject({ ok: false, error: { unchanged: true, message: expect.stringContaining("has content between") } });
    expect(createPortableEdit(session.getProject())).toEqual(before);
  });

  it("keeps the frame size asked for next to footage, and mentions black bars", async () => {
    const session = new EditingSession(); session.beginTransaction();
    const made = await executeEditingTool("create_sequence", { name: "Upright", fromMediaId: "source-video", width: 1080, height: 1920 }, session);
    expect(session.getProject().settings).toMatchObject({ width: 1080, height: 1920 });
    expect(made.summary).toContain("1080x1920");
    expect(made.summary).toContain("black bars. Use reframe_clips");
    const { width, height } = session.getProject().mediaLibrary.items.find((item) => item.id === "source-video")!.metadata;
    expect((await executeEditingTool("update_project_settings", { width, height }, session)).summary).not.toContain("black bars");
  });

  it("still enforces the limits models are not shown", async () => {
    const session = new EditingSession(); session.beginTransaction();
    const result = await executeEditingTool("rename_track", { trackId: "t", name: "x".repeat(20_000) }, session);
    expect(result).toMatchObject({ ok: false, error: { unchanged: true } });
  });

  it("puts the draft back when a tool fails halfway, so the model can try again", async () => {
    const session = new EditingSession(); session.beginTransaction();
    const { clipId } = await addFixtureClip(session);
    const before = createPortableEdit(session.getProject());
    const effect = { id: "e", type: "grain", params: { amount: 20 }, enabled: true };
    const preset = { format: "openreel-preset", version: 2, name: "Half", effects: [effect, { ...effect, id: "f", params: { nonsense: 1 } }] };
    expect(await executeEditingTool("apply_edit_preset", { clipId, preset }, session)).toMatchObject({ ok: false, error: { unchanged: true } });
    expect(createPortableEdit(session.getProject())).toEqual(before);
    data(await executeEditingTool("add_video_effect", { clipId, effectType: "grain", params: { amount: 0.2 } }, session));
  });

  it("publishes the same per-effect schemas used by validation", async () => {
    const session = new EditingSession(); session.beginTransaction();
    expect(data(await executeEditingTool("get_capabilities", {}, session)).videoEffectParams).toEqual(VIDEO_EDIT_PARAM_SCHEMAS);
  });

  it("adds and trims library media in a complete AI turn using returned stable IDs, with undo/redo", async () => {
    const before = createPortableEdit(useProjectStore.getState().getFullProject());
    let step = 0;
    const llm: LLMClient = { complete: async ({ messages }) => {
      const previous = messages.at(-1);
      const result = previous?.role === "tool" ? JSON.parse(previous.results[0].content as string) : undefined;
      const calls = [
        { name: "list_media", input: {} },
        { name: "add_track", input: { trackType: "video" } },
        { name: "add_clip", input: { trackId: result?.data?.trackId, mediaId: "source-video", startTime: 0 } },
        { name: "trim_clip", input: { clipId: result?.data?.clipId, inPoint: 2, outPoint: 7 } },
      ];
      const call = calls[step++];
      return { text: call ? "" : "Trimmed to five seconds.", stopReason: call ? "tool_use" : "end_turn", toolUses: call ? [{ id: `call-${step}`, ...call }] : [] };
    } };
    const result = await runTurn({ host: new EditingSession(), llm, tools: editingToolDefs("openai"), system: EDITING_SYSTEM, messages: [{ role: "user", content: "Trim the uploaded video to seconds 2–7" }], execute: executeEditingTool, atomic: true });
    expect(result.committed).toBe(true);
    const after = createPortableEdit(useProjectStore.getState().getFullProject());
    expect(after.project.timeline.tracks.flatMap((track) => track.clips)).toEqual([expect.objectContaining({ mediaId: "source-video", inPoint: 2, outPoint: 7, duration: 5 })]);
    await useProjectStore.getState().undo();
    expect(createPortableEdit(useProjectStore.getState().getFullProject())).toEqual(before);
    await useProjectStore.getState().redo();
    expect(createPortableEdit(useProjectStore.getState().getFullProject())).toEqual(after);
  });

  it("inserts a source range directly and returns both clip IDs when cut", async () => {
    const session = new EditingSession(); const transaction = session.beginTransaction();
    const { trackId } = data(await executeEditingTool("add_track", { trackType: "video" }, session));
    const added = data(await executeEditingTool("add_clip", { trackId, mediaId: "source-video", startTime: 4, inPoint: 2, outPoint: 8 }, session));
    expect(added).toMatchObject({ clipId: expect.any(String), inPoint: 2, outPoint: 8, duration: 6 });
    const split = data(await executeEditingTool("split_clip", { clipId: added.clipId, time: 7 }, session));
    expect(split.clipIds).toEqual(mediaTrack(session.getProject()).clips.map((clip) => clip.id));
    expect(split.clipIds).toHaveLength(2);
    await session.commitTransaction(transaction, "Cut imported video");
    expect(mediaTrack(useProjectStore.getState().project).clips.map((clip) => [clip.inPoint, clip.outPoint, clip.duration])).toEqual([[2, 5, 3], [5, 8, 3]]);
  });

  it("finds transition pairs in draft timeline order and normalizes reversed IDs and long durations", async () => {
    const session = new EditingSession(); const txn = session.beginTransaction();
    const { trackId } = data(await executeEditingTool("add_track", { trackType: "video" }, session));
    const a = data(await executeEditingTool("add_clip", { trackId, mediaId: "source-video", startTime: 0, outPoint: 2 }, session));
    const b = data(await executeEditingTool("add_clip", { trackId, mediaId: "source-video", startTime: 2, outPoint: 0.3 }, session));
    const project = session.getProject();
    session.replaceDraft({ ...project, timeline: { ...project.timeline, tracks: project.timeline.tracks.map((track) => ({ ...track, clips: [...track.clips].reverse() })) } });
    const options = data(await executeEditingTool("get_transition_options", { clipId: a.clipId }, session));
    expect(options.pairs).toEqual([expect.objectContaining({ clipAId: a.clipId, clipBId: b.clipId, maxDuration: 0.3, cutTime: 2 })]);
    const result = await executeEditingTool("add_transition", { clipAId: b.clipId, clipBId: a.clipId, transitionType: "crossfade", duration: 1 }, session);
    expect(data(result)).toMatchObject({ clipAId: a.clipId, clipBId: b.clipId, duration: 0.3, requestedDuration: 1, reordered: true });
    expect(result.summary).toContain("shortened");
    expect(mediaTrack(session.getProject()).clips.map((clip) => clip.startTime)).toEqual([2, 0]);
    await session.commitTransaction(txn, "Transition");
    expect(mediaTrack(useProjectStore.getState().project).transitions).toEqual([expect.objectContaining({ clipAId: a.clipId, clipBId: b.clipId, duration: 0.3 })]);
  });

  it.each(["gap", "overlap", "different-track", "missing", "same-clip"])("rejects a %s pair without moving or mutating any clip", async (kind) => {
    const session = new EditingSession(); session.beginTransaction();
    const { trackId } = data(await executeEditingTool("add_track", { trackType: "video" }, session));
    const a = data(await executeEditingTool("add_clip", { trackId, mediaId: "source-video", startTime: 0, outPoint: 2 }, session));
    const otherTrack = kind === "different-track" ? data(await executeEditingTool("add_track", { trackType: "video" }, session)).trackId : trackId;
    const b = data(await executeEditingTool("add_clip", { trackId: otherTrack, mediaId: "source-video", startTime: kind === "gap" ? 4 : 2, outPoint: 2 }, session));
    // The tools refuse to make an overlap, but a project can arrive with one.
    if (kind === "overlap") await session.applyAction({ type: "clip/move", id: "overlap", timestamp: 0, params: { clipId: b.clipId, startTime: 1 } });
    const before = createPortableEdit(session.getProject());
    const result = await executeEditingTool("add_transition", { clipAId: a.clipId, clipBId: kind === "missing" ? "missing" : kind === "same-clip" ? a.clipId : b.clipId, transitionType: "crossfade", duration: 1 }, session);
    expect(result).toMatchObject({ ok: false, error: { recoverable: true } });
    expect(createPortableEdit(session.getProject())).toEqual(before);
    if (kind === "gap") expect(result.error?.message).toContain("2s gap");
    if (kind === "overlap") expect(result.error?.message).toContain("overlap by 1s");
  });

  it("does not classify partially applied presets as mutation-free corrections", async () => {
    const session = new EditingSession(); session.beginTransaction();
    const { clipId, trackId } = await addFixtureClip(session);
    const b = data(await executeEditingTool("add_clip", { trackId, mediaId: "source-video", startTime: 12, outPoint: 2 }, session));
    const result = await executeEditingTool("apply_edit_preset", { clipId, nextClipId: b.clipId, preset: { format: "openreel-preset", version: 1, name: "Look and cut", effects: [{ id: "effect", type: "brightness", params: { value: 0.1 }, enabled: true }], transition: { type: "crossfade", duration: 1, params: {} } } }, session);
    expect(result).toMatchObject({ ok: false, error: { recoverable: false } });
  });

  it("repairs a rejected transition in the same atomic turn and commits one undoable edit", async () => {
    const before = createPortableEdit(useProjectStore.getState().getFullProject());
    let step = 0, trackId: unknown, a: unknown, b: unknown, retryOf: unknown;
    const events: AgentEvent[] = [];
    const llm: LLMClient = { complete: async ({ messages }) => {
      expect(useProjectStore.getState().project.timeline.tracks.flatMap((track) => track.clips)).toHaveLength(0);
      const previous = messages.at(-1);
      const result = previous?.role === "tool" ? JSON.parse(previous.results[0].content as string) : undefined;
      if (step === 1) trackId = result.data.trackId;
      if (step === 2) a = result.data.clipId;
      if (step === 3) b = result.data.clipId;
      if (step === 4) { expect(result.error.code).toBe("TRANSITION_NOT_ADJACENT"); retryOf = result.error.retryOf; }
      const calls = [
        { name: "add_track", input: { trackType: "video" } },
        { name: "add_clip", input: { trackId, mediaId: "source-video", startTime: 0, outPoint: 2 } },
        { name: "add_clip", input: { trackId, mediaId: "source-video", startTime: 4, outPoint: 2 } },
        { name: "add_transition", input: { clipAId: a, clipBId: b, transitionType: "crossfade", duration: 1 } },
        { name: "move_clip", input: { clipId: b, startTime: 2 } },
        { name: "get_transition_options", input: { clipId: a } },
        { name: "add_transition", input: { clipAId: a, clipBId: b, transitionType: "crossfade", duration: 1, retryOf } },
      ];
      const call = calls[step++];
      return { text: call ? "" : "Joined the clips and added the transition.", stopReason: call ? "tool_use" : "end_turn", toolUses: call ? [{ id: `call-${step}`, ...call }] : [] };
    } };
    const result = await runTurn({ host: new EditingSession(), llm, tools: editingToolDefs("openai"), system: EDITING_SYSTEM, messages: [{ role: "user", content: "Join two two-second cuts and add a transition" }], execute: executeEditingTool, atomic: true, onEvent: (event) => events.push(event) });
    expect(result.committed).toBe(true);
    expect(events).toContainEqual({ type: "tool_recovered", callIds: ["call-4"], repairedBy: "call-7" });
    const after = createPortableEdit(useProjectStore.getState().getFullProject());
    expect(mediaTrack(after.project).clips.map((clip) => clip.startTime)).toEqual([0, 2]);
    expect(mediaTrack(after.project).transitions).toHaveLength(1);
    await useProjectStore.getState().undo(); expect(createPortableEdit(useProjectStore.getState().getFullProject())).toEqual(before);
    await useProjectStore.getState().redo(); expect(createPortableEdit(useProjectStore.getState().getFullProject())).toEqual(after);
  });

  it("commits the reported vignette intensity call as amount and supports updating it", async () => {
    const session = new EditingSession(); const transaction = session.beginTransaction();
    const { clipId } = await addFixtureClip(session);
    const params = { intensity: 0.3 };
    const { effectId } = data(await executeEditingTool("add_video_effect", { clipId, effectType: "vignette", params }, session));
    expect(effectId).toEqual(expect.any(String));
    expect(params).toEqual({ intensity: 0.3 });
    expect(mediaTrack(session.getProject()).clips[0].effects[0].params).toEqual({ amount: 30 });
    data(await executeEditingTool("update_video_effect", { clipId, effectId, params: { intensity: 0.5, feather: 0.7 } }, session));
    await session.commitTransaction(transaction, "Vignette");
    expect(mediaTrack(createPortableEdit(useProjectStore.getState().getFullProject()).project).clips[0].effects[0]).toMatchObject({ type: "vignette", params: { amount: 0.5, feather: 0.7 } });
  });

  it.each([
    { intensity: 2 }, { intensity: "0.3" }, { intensity: 0.3, amount: 0.8 }, { amount: 0.3, unknown: 1 },
  ])("rejects invalid or conflicting effect parameters before mutation: %j", async (params) => {
    const session = new EditingSession(); session.beginTransaction();
    const { clipId } = await addFixtureClip(session);
    const result = await executeEditingTool("add_video_effect", { clipId, effectType: "vignette", params }, session);
    expect(result.ok).toBe(false);
    expect(mediaTrack(session.getProject()).clips[0].effects).toHaveLength(0);
  });

  it.each([
    ["brightness", { value: 0.2 }, { value: 20 }], ["blur", { radius: 3, type: "gaussian", angle: 45 }, { radius: 3, type: "gaussian", angle: 45 }], ["grain", { amount: 0.2, size: 1, colored: false }, { amount: 20, size: 1, colored: false }],
  ])("adds and updates supported %s parameters without breaking portable edits", async (effectType, params, runtime) => {
    const before = createPortableEdit(useProjectStore.getState().getFullProject());
    const session = new EditingSession(); const transaction = session.beginTransaction();
    const { clipId } = await addFixtureClip(session);
    const { effectId } = data(await executeEditingTool("add_video_effect", { clipId, effectType, params }, session));
    data(await executeEditingTool("update_video_effect", { clipId, effectId, params }, session));
    expect(mediaTrack(session.getProject()).clips[0].effects[0].params).toEqual(runtime);
    expect(data(await executeEditingTool("get_clip", { clipId }, session)).effects).toEqual([expect.objectContaining({ params })]);
    await session.commitTransaction(transaction, "Effect");
    const after = createPortableEdit(useProjectStore.getState().getFullProject());
    expect(mediaTrack(after.project).clips[0].effects[0].params).toEqual(params);
    await useProjectStore.getState().undo(); expect(createPortableEdit(useProjectStore.getState().getFullProject())).toEqual(before);
    await useProjectStore.getState().redo(); expect(createPortableEdit(useProjectStore.getState().getFullProject())).toEqual(after);
  });

  it("keeps runtime strength when a normalized partial update changes only grain size", async () => {
    const session = new EditingSession(); session.beginTransaction();
    const { clipId } = await addFixtureClip(session);
    const { effectId } = data(await executeEditingTool("add_video_effect", { clipId, effectType: "grain", params: { amount: 0.29, size: 1 } }, session));
    const params = { size: 2 };
    data(await executeEditingTool("update_video_effect", { clipId, effectId, params }, session));
    expect(params).toEqual({ size: 2 });
    expect(mediaTrack(session.getProject()).clips[0].effects[0].params).toEqual({ amount: 29, size: 2 });
    expect(data(await executeEditingTool("get_clip", { clipId }, session)).effects).toEqual([expect.objectContaining({ params: { amount: 0.29, size: 2 } })]);
  });

  it("retains strict validation and locked-track protection for effect updates and new clips", async () => {
    const session = new EditingSession(); session.beginTransaction();
    const { clipId, trackId } = await addFixtureClip(session);
    const { effectId } = data(await executeEditingTool("add_video_effect", { clipId, effectType: "vignette", params: { amount: 0.3 } }, session));
    expect((await executeEditingTool("update_video_effect", { clipId, effectId, params: { intensity: 2 } }, session)).ok).toBe(false);
    expect((await executeEditingTool("add_video_effect", { clipId, effectType: "blur", params: { intensity: 0.3 } }, session)).ok).toBe(false);
    expect((await executeEditingTool("add_video_effect", { clipId, effectType: "blur", params: { type: "script" } }, session)).ok).toBe(false);
    expect((await executeEditingTool("add_video_effect", { clipId, effectType: "grain", params: { type: "gaussian" } }, session)).ok).toBe(false);
    await session.applyAction({ type: "track/lock", id: crypto.randomUUID(), timestamp: Date.now(), params: { trackId, locked: true } });
    expect((await executeEditingTool("add_clip", { trackId, mediaId: "source-video", startTime: 10 }, session)).ok).toBe(false);
    expect((await executeEditingTool("update_video_effect", { clipId, effectId, params: { intensity: 0.5 } }, session)).ok).toBe(false);
    expect(mediaTrack(session.getProject()).clips).toHaveLength(1);
    expect(mediaTrack(session.getProject()).clips[0].effects[0].params).toEqual({ amount: 30 });
  });

  it.each([{ inPoint: 8, outPoint: 2 }, { inPoint: 10 }, { outPoint: 11 }])("rejects invalid source ranges before adding a clip: %j", async (range) => {
    const session = new EditingSession(); session.beginTransaction();
    const { trackId } = data(await executeEditingTool("add_track", { trackType: "video" }, session));
    const result = await executeEditingTool("add_clip", { trackId, mediaId: "source-video", startTime: 0, ...range }, session);
    expect(result.ok).toBe(false);
    expect(session.getProject().timeline.tracks.find((track) => track.id === trackId)!.clips).toHaveLength(0);
  });
});
