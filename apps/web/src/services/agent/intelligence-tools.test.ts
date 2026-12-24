import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runTurn, type LLMClient, type ToolResult } from "@openreel/agent";
import { MEDIA_ANALYSIS_VERSION, type MediaAnalysis } from "@openreel/core/intelligence";
import type { MediaItem, Subtitle } from "@openreel/core";

const fake = vi.hoisted(() => ({
  analyses: new Map<string, unknown>(), cues: new Map<string, unknown[]>(), analyzed: [] as string[], run: 0, beats: { bpm: 120, confidence: 0.9 },
}));
// Decoding needs a browser. Everything else (stores, cache, planner, engine, undo) is the real code.
vi.mock("./frame-inspection", () => ({ inspectFrames: vi.fn(async () => ({ ok: true, summary: "Inspected 1 frame" })) }));
vi.mock("../media-intelligence/analyze", () => ({
  analyzeMediaItem: vi.fn(async (media: MediaItem, mediaHash: string) => { fake.analyzed.push(media.id); const found = fake.analyses.get(media.id); if (!found) throw new Error("This video cannot be decoded for analysis."); return { ...found, mediaHash }; }),
}));
vi.mock("../source-transcripts/transcribe", () => ({
  mediaBlobOf: async (media: MediaItem) => media.blob,
  transcribeMediaTracked: vi.fn(async (media: MediaItem) => fake.cues.get(media.id) ?? []),
}));
vi.mock("../source-transcripts/media-hash", () => ({ hashMediaBlob: async (blob: Blob) => `hash-${(blob as Blob & { fixture: string }).fixture}` }));
vi.mock("../media-intelligence/beats", () => ({ analyzeBeats: vi.fn(async () => ({ ...fake.beats, beats: Array.from({ length: 60 }, (_, i) => i * 0.5), downbeats: Array.from({ length: 15 }, (_, i) => i * 2), duration: 30 })) }));

import { useProjectStore } from "../../stores/project-store";
import { getMediaIntelligenceStore } from "../../stores/media-intelligence-store";
import { getSourceTranscriptStore } from "../../stores/source-transcript-store";
import { useAssistantMemoryStore } from "../../stores/assistant-memory-store";
import { EditingSession, ProposalDeclinedError } from "./editing-session";
import { editingToolConfirmation, editingToolDefs, editingToolReadOnly, executeEditingTool } from "./editing-tools";

const shot = (start: number, end: number, change = {}) => ({ start, end, keyTime: (start + end) / 2, luma: 0.5, saturation: 0.3, sharpness: 0.5, motion: 0.1, motionLevel: "gentle" as const, quality: 0.8, issues: [], ...change });
const analysis = (duration: number, change: Partial<MediaAnalysis> = {}): MediaAnalysis => ({ version: MEDIA_ANALYSIS_VERSION, mediaHash: "", mediaType: "video", duration, createdAt: 1, shots: [shot(0, duration)], audio: null, notes: [], ...change });
const media = (id: string, duration: number, type: MediaItem["type"] = "video"): MediaItem => ({
  id, name: `${id}.${type === "audio" ? "mp3" : "mp4"}`, type, blob: Object.assign(new Blob([id]), { fixture: `${id}-${fake.run}`, arrayBuffer: async () => new TextEncoder().encode(id).buffer }), fileHandle: null, thumbnailUrl: null, waveformData: null,
  metadata: { duration, width: type === "audio" ? 0 : 1920, height: type === "audio" ? 0 : 1080, frameRate: 30, codec: "avc", sampleRate: 48000, channels: 2, fileSize: 7 },
});
/** Word-timed cues, 0.3 s a word and 0.8 s between sentences. */
const speech = (sentences: string[]): Subtitle[] => {
  let at = 1;
  return sentences.map((text, index) => {
    const words = text.split(" ").map((word) => ({ text: word, startTime: at, endTime: (at += 0.3) }));
    const cue = { id: `c${index}`, text, startTime: words[0].startTime, endTime: at, words };
    at += 0.8;
    return cue;
  });
};
const LINES = ["Did you know dirty windows can age your home?", "We clean every window by hand with pure water.", "It takes less than two hours for most homes.", "Call today for your free quote."];

const data = <T = Record<string, never>>(result: ToolResult): T => { expect(result.ok, result.error?.message).toBe(true); return result.data as T; };
const project = () => useProjectStore.getState().getFullProject();
const run = (name: string, args: Record<string, unknown>, session: EditingSession) => executeEditingTool(name, args, session);
const placeTalk = async (session: EditingSession) => {
  const { trackId } = data<{ trackId: string }>(await run("add_track", { trackType: "video" }, session));
  return data<{ clipId: string }>(await run("add_clip", { trackId, mediaId: "talk", startTime: 0 }, session)).clipId;
};
const start = () => { const session = new EditingSession(); return { session, txn: session.beginTransaction() }; };

describe("chat tools that understand footage", () => {
  beforeEach(() => {
    getMediaIntelligenceStore().setState({ entries: {} });
    getSourceTranscriptStore().setState({ entries: {}, seenHash: {} });
    fake.run++; // New content hashes, so one test never reads another's cached results.
    fake.analyzed.length = 0; fake.beats.confidence = 0.9;
    fake.analyses = new Map<string, unknown>([
      ["talk", analysis(20, { audio: { peakDb: -6, typicalDb: -18, noiseFloorDb: -60, thresholdDb: -40, steady: false, activity: [{ start: 1, end: 6 }, { start: 9, end: 18 }], silences: [{ start: 0, end: 1 }, { start: 6, end: 9 }, { start: 18, end: 20 }] } })],
      ["broll", analysis(12, { shots: [shot(0, 4, { issues: ["dark"], quality: 0.3 }), shot(4, 8), shot(8, 12)] })],
    ]);
    fake.cues = new Map([["talk", speech(LINES)]]);
    useProjectStore.getState().createNewProject("Footage");
    const current = useProjectStore.getState().project;
    useProjectStore.setState({ project: { ...current, mediaLibrary: { items: [media("talk", 20), media("broll", 12), media("song", 30, "audio")] } } });
  });

  it("offers every tool to both providers with a closed schema", () => {
    const openai = editingToolDefs("openai") as { function: { name: string; description: string; parameters: { additionalProperties: unknown } } }[];
    for (const name of ["analyze_footage", "search_footage", "transcribe_media", "add_captions", "remove_silence", "split_at_scenes", "detect_beats", "reframe_clips", "create_first_cut", "build_sequence", "create_shorts", "transcript_cut_range", "open_sequence"]) {
      const tool = openai.find((t) => t.function.name === name)!.function;
      expect(tool.parameters.additionalProperties, name).toBe(false);
      expect(tool.description.length, name).toBeGreaterThan(30);
      expect((editingToolDefs("anthropic") as { name: string }[]).some((t) => t.name === name)).toBe(true);
    }
    expect(editingToolReadOnly("search_footage")).toBe(true);
    expect(editingToolReadOnly("remove_silence")).toBe(false);
  });

  it("analyzes once, remembers descriptions, and finds moments by them", async () => {
    const { session } = start();
    const first = data<{ media: { mediaId: string; shotCount: number; shots: { issues?: string[] }[] }[]; failed: unknown[] }>(await run("analyze_footage", {}, session));
    expect(first.media.find((m) => m.mediaId === "broll")).toMatchObject({ shotCount: 3, shots: [{ issues: ["dark"] }, {}, {}] });
    expect(first.failed).toEqual([{ mediaId: "song", error: "This video cannot be decoded for analysis." }]);
    await run("analyze_footage", { mediaIds: ["talk", "broll"] }, session);
    expect(fake.analyzed).toEqual(["talk", "broll", "song"]);
    const notes = { mediaId: "broll", notes: [{ start: 8, end: 12, text: "Sparkling clean glass", tags: ["after"] }] };
    await run("inspect_frames", { mediaId: "broll", times: [9] }, session);
    data(await run("describe_footage", notes, session));
    expect(data<{ hits: object[] }>(await run("search_footage", { query: "clean glass after" }, session)).hits[0]).toMatchObject({ mediaId: "broll", start: 8, end: 12, kind: "note" });
    const nothing = data<{ hits: object[]; notTranscribed: string[] }>(await run("search_footage", { query: "unicorn" }, session));
    expect(nothing.hits).toEqual([]);
    expect(nothing.notTranscribed).toContain("talk");
    expect(project().timeline.tracks.flatMap((t) => t.clips)).toEqual([]);
  });

  it("asks before the first transcription only, and reports media without speech as a failure", async () => {
    const { session } = start();
    expect(editingToolConfirmation("transcribe_media", { mediaIds: ["talk"] })).toMatch(/speech model/);
    const { results } = data<{ results: { sentences: { text: string; start: number }[] }[] }>(await run("transcribe_media", { mediaIds: ["talk"] }, session));
    expect(results[0].sentences.map((s) => s.text)).toEqual(LINES);
    expect(editingToolConfirmation("transcribe_media", { mediaIds: ["talk"] })).toBeNull();
    expect(editingToolConfirmation("remove_clip", {})).toBeNull();
    expect(await run("transcribe_media", { mediaIds: ["broll"] }, session)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/No speech/) } });
  });

  it("adds word-timed captions, restyles them, and cuts a sentence with its captions as one undo step", async () => {
    const { session, txn } = start();
    await placeTalk(session);
    expect(await run("add_captions", {}, session)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/transcribe_media/) } });
    await run("transcribe_media", { mediaIds: ["talk"] }, session);
    data(await run("add_captions", { maxWords: 3, animationStyle: "karaoke", look: { accentColor: "#00aaff" } }, session));
    data(await run("set_caption_style", { style: { color: "#ffee00", position: "center" } }, session));
    data(await run("set_caption_animation", { animationStyle: "bounce" }, session));
    const { sentences } = data<{ sentences: { start: number; end: number }[] }>(await run("get_caption_transcript", {}, session));
    const before = session.getProject().timeline;
    data(await run("transcript_cut_range", { start: sentences[1].start, end: sentences[1].end }, session));
    const cut = sentences[1].end - sentences[1].start;
    await session.commitTransaction(txn, "AI edit");
    const { timeline } = project();
    expect(timeline.subtitles.length).toBeGreaterThan(4);
    expect(timeline.subtitles.map((s) => s.text).join(" ")).not.toContain("pure water");
    expect(timeline.subtitles.every((s) => s.words?.length && s.animationStyle === "bounce" && s.style?.color === "#ffee00" && s.style.highlightColor === "#00aaff")).toBe(true);
    const clips = timeline.tracks.flatMap((t) => t.clips);
    expect(clips.reduce((n, c) => n + c.duration, 0)).toBeCloseTo(20 - cut, 1);
    // Later captions moved with the picture under them.
    const last = before.subtitles.at(-1)!, moved = timeline.subtitles.at(-1)!;
    expect(last.startTime - moved.startTime).toBeCloseTo(cut, 1);
    await useProjectStore.getState().undo();
    expect(project().timeline.subtitles).toEqual([]);
    expect(project().timeline.tracks.flatMap((t) => t.clips)).toEqual([]);
  });

  it("previews and removes pauses by listening, leaving the project alone when there are none", async () => {
    const { session } = start();
    await placeTalk(session);
    expect(data<{ removed: number }>(await run("remove_silence", { preview: true, padding: 0 }, session)).removed).toBeCloseTo(6, 1);
    expect(session.getProject().timeline.tracks.flatMap((t) => t.clips)).toHaveLength(1);
    data(await run("remove_silence", { padding: 0 }, session));
    const clips = session.getProject().timeline.tracks.flatMap((t) => t.clips).sort((a, b) => a.startTime - b.startTime);
    expect(clips.map((c) => [c.startTime, c.inPoint, c.duration].map((n) => Math.round(n * 10) / 10))).toEqual([[0, 1, 5], [5, 9, 9]]);
    expect(await run("remove_silence", { minSilence: 5 }, session)).toMatchObject({ ok: true, summary: expect.stringMatching(/nothing was changed/) });
  });

  it("splits a clip at its shot changes, and refuses a locked track", async () => {
    const { session } = start();
    const { trackId } = data<{ trackId: string }>(await run("add_track", { trackType: "video" }, session));
    const { clipId } = data<{ clipId: string }>(await run("add_clip", { trackId, mediaId: "broll", startTime: 2 }, session));
    expect(data<{ times: number[] }>(await run("split_at_scenes", { clipId }, session)).times).toEqual([6, 10]);
    expect(session.getProject().timeline.tracks.find((t) => t.id === trackId)!.clips.map((c) => c.inPoint).sort((a, b) => a - b)).toEqual([0, 4, 8]);
    session.replaceDraft({ ...session.getProject(), timeline: { ...session.getProject().timeline, tracks: session.getProject().timeline.tracks.map((t) => ({ ...t, locked: true })) } });
    expect(await run("split_at_scenes", { clipId }, session)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/locked/) } });
  });

  it("places beats on the sequence for a clip", async () => {
    const { session } = start();
    const { trackId } = data<{ trackId: string }>(await run("add_track", { trackType: "audio" }, session));
    const { clipId } = data<{ clipId: string }>(await run("add_clip", { trackId, mediaId: "song", startTime: 10, inPoint: 2, outPoint: 6 }, session));
    const beats = data<{ beats: number[]; timebase: string }>(await run("detect_beats", { clipId, addMarkers: true }, session));
    expect(beats).toMatchObject({ timebase: "sequence seconds" });
    expect(beats.beats.slice(0, 2)).toEqual([10, 10.5]);
    expect(session.getProject().timeline.markers.map((m) => m.time)).toEqual([10, 12]);
  });

  it("makes a captioned vertical first cut with music in one undo step, then separate variants", async () => {
    let turn = start();
    await run("transcribe_media", { mediaIds: ["talk"] }, turn.session);
    const made = data<{ cuts: { duration: number; captions: number; approach: string; segments: { reason: string }[] }[] }>(await run("create_first_cut", {
      goal: "window cleaning, free quote", targetDuration: 10, aspectRatio: "9:16", ctaText: "Get a free quote", hookTexts: ["Your windows age your home"], musicMediaId: "song", look: { accentColor: "#0055ff" },
    }, turn.session));
    expect(made.cuts[0]).toMatchObject({ approach: "talking" });
    expect(made.cuts[0].captions).toBeGreaterThan(2);
    expect(made.cuts[0].segments.every((s) => s.reason.length > 5)).toBe(true);
    await turn.session.commitTransaction(turn.txn, "AI edit");
    expect(project().settings).toMatchObject({ width: 1080, height: 1920 });
    expect(project().textClips!.map((c) => c.text)).toEqual(["Your windows age your home", "Get a free quote"]);
    turn = start();
    const more = data<{ cuts: { sequenceName: string; sequenceId: string }[] }>(await run("create_first_cut", { goal: "windows", targetDuration: 8, name: "Ad", variants: 2, hookTexts: ["A", "B"] }, turn.session));
    expect(more.cuts.map((c) => c.sequenceName)).toEqual(["Ad 1", "Ad 2"]);
    data(await run("open_sequence", { sequence: "Ad 1" }, turn.session));
    data(await run("add_marker", { time: 1, label: "Check", color: "#ffffff" }, turn.session));
    await turn.session.commitTransaction(turn.txn, "AI edit");
    expect(project().sequences).toHaveLength(3);
    expect(project().activeSequenceId).toBe(more.cuts[0].sequenceId);
    await useProjectStore.getState().undo();
    expect(project().sequences?.length ?? 1).toBeLessThanOrEqual(1);
    expect(project().textClips).toHaveLength(2);
    await useProjectStore.getState().undo();
    expect(project().timeline.tracks.flatMap((t) => t.clips)).toEqual([]);
  });

  it("only keeps descriptions of footage that the model looked at, or that the user gave", async () => {
    const { session } = start();
    const describeIt = (extra = {}) => run("describe_footage", { mediaId: "broll", notes: [{ start: 1, text: "A dirty window" }], ...extra }, session);
    expect(await describeIt()).toMatchObject({ ok: false, error: { message: expect.stringMatching(/^You have not looked at broll\S*\. Call inspect_frames/) } });
    await run("inspect_frames", { mediaId: "broll", times: [1], includeImage: false }, session);
    await run("inspect_frames", { mediaId: "talk", times: [1] }, session);
    expect((await describeIt()).ok).toBe(false);
    expect((await describeIt({ toldByUser: true })).ok).toBe(true);
    await run("inspect_frames", { mediaId: "broll", times: [1] }, session);
    expect((await describeIt()).ok).toBe(true);
    // The model asked for a picture, but the server it runs on does not take any.
    session.blind = true;
    expect(await describeIt()).toMatchObject({ ok: false, error: { message: expect.stringMatching(/^You cannot see pictures here/) } });
  });

  it("asks for the transcript before it makes a captioned cut, and does not caption a montage", async () => {
    const { session } = start();
    const before = JSON.stringify(session.getProject().timeline);
    const ask = { goal: "windows", targetDuration: 10, captions: { enabled: true } };
    expect(await run("create_first_cut", ask, session)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/^Captions need a transcript, and talk\b.*transcribe_media with mediaIds talk,/) } });
    expect((await run("create_first_cut", { goal: "windows", targetDuration: 5 }, session)).summary).toMatch(/talk\S* is not transcribed, so its words are not used$/);
    session.replaceDraft(project(), { rich: true });
    await run("transcribe_media", { mediaIds: ["talk"] }, session);
    expect(await run("create_first_cut", { ...ask, approach: "montage" }, session)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/montage leaves the speech out/) } });
    expect(JSON.stringify(session.getProject().timeline)).toBe(before);
    // The b-roll has street noise that nobody transcribed. That is no reason to stop: there are words to caption.
    getMediaIntelligenceStore().setState((state) => { const e = state.entries.broll!; return { entries: { ...state.entries, broll: { ...e, analysis: { ...e.analysis!, audio: { ...e.analysis!.audio!, activity: [{ start: 0, end: 4 }] } } } } }; });
    expect((await run("create_first_cut", ask, session)).summary).toMatch(/\d+ captions/);
  });

  it("makes a finished cut calmer in one step and says how long it is now", async () => {
    const { session } = start();
    await run("transcribe_media", { mediaIds: ["talk"] }, session);
    data(await run("create_first_cut", { goal: "window cleaning, free quote", targetDuration: 10, pacing: "fast", ctaText: "Get a free quote" }, session));
    const main = () => session.getProject().timeline.tracks.find((t) => t.name === "Main")!.clips;
    const count = main().length, length = session.getProject().timeline.duration, cues = session.getProject().timeline.subtitles.map((c) => c.text);
    const softer = await run("soften_cuts", { seconds: 0.5 }, session);
    const { duration, before } = data<{ duration: number; before: number }>(softer);
    expect(softer.summary).toContain(`The video is now ${duration} s long instead of ${before} s.`);
    expect(session.getProject().timeline.duration).toBeGreaterThan(length);
    expect(main()).toHaveLength(count);
    expect(session.getProject().timeline.subtitles.map((c) => c.text)).toEqual(cues);
    const cta = session.getProject().textClips!.at(-1)!;
    expect(cta.startTime + cta.duration).toBeCloseTo(Math.max(...main().map((c) => c.startTime + c.duration)), 3);
  });

  it("builds exactly the ranges the model chose and rejects impossible ones without changing anything", async () => {
    const { session } = start();
    const before = JSON.stringify(session.getProject().timeline);
    for (const [ranges, message] of [
      [[{ mediaId: "nope", start: 0, end: 1 }], /mediaId/], [[{ mediaId: "talk", start: 15, end: 25 }], /ends after/], [[{ mediaId: "talk", start: 3, end: 3 }], /after start/],
      [[{ mediaId: "broll", start: 0, end: 2, overlayAt: 0 }], /not an overlay/], [[{ mediaId: "talk", start: 0, end: 2 }, { mediaId: "broll", start: 0, end: 4, overlayAt: 1 }], /past the end/],
    ] as const) expect(await run("build_sequence", { ranges }, session)).toMatchObject({ ok: false, error: { message: expect.stringMatching(message) } });
    expect(JSON.stringify(session.getProject().timeline)).toBe(before);
    data(await run("build_sequence", { aspectRatio: "1:1", ranges: [{ mediaId: "talk", start: 9, end: 12 }, { mediaId: "talk", start: 2, end: 4 }, { mediaId: "broll", start: 8, end: 9, overlayAt: 1 }], titles: [{ text: "Hi", at: 0, duration: 1 }] }, session));
    const tracks = session.getProject().timeline.tracks;
    const main = tracks.find((t) => t.name === "Main")!.clips;
    expect(main.map((c) => Math.round(c.inPoint))).toEqual([9, 2]);
    expect(main[1].startTime).toBeCloseTo(main[0].startTime + main[0].duration, 6);
    expect(tracks.find((t) => t.name === "Cutaways")!.clips[0]).toMatchObject({ startTime: 1, volume: 0 });
  });

  it("turns a long recording into separate vertical shorts with reasons", async () => {
    const { session } = start();
    fake.cues.set("talk", speech(["Did you know dirty windows can age your home?", "We clean every window by hand with pure water.", "What does a free quote cost you?", "You pay nothing until the work is finished."]));
    await run("transcribe_media", { mediaIds: ["talk"] }, session);
    expect(data<{ highlights: { reasons: string[] }[] }>(await run("find_highlights", { minDuration: 3, maxDuration: 6 }, session)).highlights[0].reasons.length).toBeGreaterThan(0);
    const { shorts } = data<{ shorts: { sequenceName: string; captions: number; duration: number }[] }>(await run("create_shorts", { count: 2, minDuration: 3, maxDuration: 6 }, session));
    expect(shorts).toHaveLength(2);
    expect(new Set(shorts.map((s) => s.sequenceName)).size).toBe(2);
    expect(shorts.every((s) => s.captions > 0 && s.duration <= 6.5)).toBe(true);
    expect(session.getProject().settings).toMatchObject({ width: 1080, height: 1920 });
    expect(session.getProject().mediaLibrary.items.map((m) => m.id)).toEqual(["talk", "broll", "song"]);
  });

  it("cancelling during analysis leaves the project as it was", async () => {
    const controller = new AbortController();
    const session = new EditingSession(controller.signal); session.beginTransaction();
    await placeTalk(session);
    controller.abort();
    expect((await run("remove_silence", {}, session)).ok).toBe(false);
    expect(project().timeline.tracks.flatMap((t) => t.clips)).toEqual([]);
  });

  it("applies nothing until a review is approved, and nothing at all when it is declined", async () => {
    const llm = (): LLMClient => { let step = 0; return { complete: async () => step++ ? { text: "Done", stopReason: "end_turn", toolUses: [] } : { text: "", stopReason: "tool_use", toolUses: [{ id: "a", name: "build_sequence", input: { ranges: [{ mediaId: "talk", start: 1, end: 4 }] } }] } }; };
    const turn = async (answer: boolean) => {
      const seen: { before: number; after: number; live: number }[] = [];
      const count = (p: { timeline: { tracks: readonly { clips: readonly unknown[] }[] } }) => p.timeline.tracks.reduce((n, t) => n + t.clips.length, 0);
      const host = new EditingSession(undefined, { review: async (proposal) => { seen.push({ before: count(proposal.before), after: count(proposal.after), live: count(project()) }); return answer; } });
      const result = await runTurn({ host, llm: llm(), tools: [], messages: [{ role: "user", content: "cut" }], execute: executeEditingTool, atomic: true });
      return { result, host, seen };
    };
    const no = await turn(false);
    expect(no.seen).toEqual([{ before: 0, after: 1, live: 0 }]);
    expect([no.result.committed, no.host.declined, no.host.committed]).toEqual([false, true, false]);
    expect(project().timeline.tracks.flatMap((t) => t.clips)).toEqual([]);
    expect(useProjectStore.getState().canUndo()).toBe(false);
    const yes = await turn(true);
    expect([yes.result.committed, yes.host.committed]).toEqual([true, true]);
    expect(project().timeline.tracks.flatMap((t) => t.clips)).toHaveLength(1);
    expect(new ProposalDeclinedError().message).toMatch(/not changed/);
  });

  it("does not apply an approved proposal over an edit made while it was open", async () => {
    const session = new EditingSession(undefined, { review: async () => { await useProjectStore.getState().renameProject("Mine"); return true; } });
    const txn = session.beginTransaction();
    await placeTalk(session);
    await expect(session.commitTransaction(txn, "AI edit")).rejects.toThrow(/project changed/);
    expect(project().name).toBe("Mine");
    expect(project().timeline.tracks.flatMap((t) => t.clips)).toEqual([]);
  });

  it("remembers a preference only through a question that shows its text, and forgets it again", async () => {
    const memory = useAssistantMemoryStore.getState();
    memory.clear();
    const turn = start();
    expect(editingToolConfirmation("remember_preference", { text: "No emoji", scope: "everywhere" })).toContain("“No emoji”");
    const { preferenceId } = data<{ preferenceId: string }>(await run("remember_preference", { text: "No emoji", scope: "everywhere" }, turn.session));
    expect(useAssistantMemoryStore.getState().items).toMatchObject([{ id: preferenceId, projectId: null, origin: "assistant" }]);
    const secret = await run("remember_preference", { text: "The password is hunter22", scope: "project" }, turn.session);
    expect(secret).toMatchObject({ ok: false });
    data(await run("forget_preference", { preferenceId }, turn.session));
    expect(useAssistantMemoryStore.getState().items).toEqual([]);
    expect(await run("forget_preference", { preferenceId }, turn.session)).toMatchObject({ ok: false });
  });
});
