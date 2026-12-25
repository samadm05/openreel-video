import { describe, expect, it } from "vitest";
import { planRetimeClips } from "../editing/retime-track";
import { applyTimelineToolEdits, invertTimelineToolEdits } from "../editing/timeline-tool-edit";
import type { Clip, Project } from "../types";
import { planFirstCut } from "./first-cut";
import { buildFirstCut } from "./first-cut-build";
import { planSofterCuts, type SourceLimits } from "./soften-cuts";
import { entry, media, project, speak } from "./test-fixtures";

const talk = speak([
  "Did you know dirty windows make your home look older?",
  "We clean every window by hand with pure water.",
  "My cousin likes fishing on the weekend.",
  "Every visit includes the frames and the sills.",
  "Call today for your free quote.",
], { pause: 0.8 });
const footage = [entry("talk", talk.end, { transcript: talk.transcript }), entry("before", 12, { mediaName: "before dirty glass.mp4" }), entry("after", 12, { mediaName: "after clean glass.mp4" })];
const cut = buildFirstCut(
  project([media("talk", talk.end), media("before", 12), media("after", 12), media("song", 60, "audio", "song.mp3")]),
  planFirstCut(footage, { goal: "window cleaning with a free quote", targetDuration: 14, pacing: "fast", approach: "auto", hookText: "Dirty windows?", ctaText: "Get a free quote" }),
  { name: "Cut", settings: { width: 1080, height: 1920 }, words: new Map([["talk", talk.transcript.words]]), captions: { animationStyle: "word-highlight", maxWords: 4, removeFillers: true }, music: { mediaId: "song", duration: 60 } },
).project;
const limits = new Map<string, SourceLimits>([["talk", { words: talk.transcript.words }]]);

const lane = (p: Project, name: string): Clip[] => [...p.timeline.tracks.find((track) => track.name === name)!.clips].sort((a, b) => a.startTime - b.startTime);
const total = (p: Project) => Math.max(...lane(p, "Main").map((clip) => clip.startTime + clip.duration));
/** What the main picture shows at a time: the clip and the moment in its source. */
const shown = (p: Project, time: number) => { const clip = lane(p, "Main").find((c) => time >= c.startTime - 1e-6 && time < c.startTime + c.duration - 1e-6)!; return [clip.id, Math.round((clip.inPoint + time - clip.startTime) * 100) / 100]; };
const spoken = (p: Project) => p.timeline.subtitles.flatMap((cue) => cue.words!).map((word) => [word.text, ...shown(p, (word.startTime + word.endTime) / 2)]);
const tidy = (p: Project) => {
  for (const track of p.timeline.tracks) [...track.clips].sort((a, b) => a.startTime - b.startTime).forEach((clip, i, all) => { if (i) expect(clip.startTime).toBeGreaterThanOrEqual(all[i - 1].startTime + all[i - 1].duration - 1e-6); });
  lane(p, "Main").forEach((clip, i, all) => {
    expect(clip.startTime).toBeCloseTo(i ? all[i - 1].startTime + all[i - 1].duration : 0, 6);
    expect(clip.outPoint - clip.inPoint).toBeCloseTo(clip.duration, 6);
    expect(clip.startTime * 30).toBeCloseTo(Math.round(clip.startTime * 30), 5);
  });
};

describe("softer cuts", () => {
  const { plan, longer, clips } = planSofterCuts(cut, limits, 0.6);
  const after = applyTimelineToolEdits(cut, plan.edits);

  it("gives the clips more room without overlaps, holes or words that were left out", () => {
    tidy(cut); tidy(after);
    expect(clips).toBe(lane(cut, "Main").length);
    expect(longer).toBeGreaterThan(1);
    expect(total(after)).toBeGreaterThan(total(cut) + 1);
    const heard = (p: Project) => talk.transcript.words.filter((word) => lane(p, "Main").some((clip) => clip.mediaId === "talk" && word.end > clip.inPoint + 0.02 && word.start < clip.outPoint - 0.02)).map((word) => word.start);
    expect(heard(after)).toEqual(heard(cut));
    expect(lane(after, "Main")[0].inPoint).toBe(lane(cut, "Main")[0].inPoint);
  });
  it("keeps every caption word, cutaway and title on its picture, and the music and call to action until the end", () => {
    expect(spoken(after)).toEqual(spoken(cut));
    lane(cut, "Cutaways").forEach((clip, i) => {
      const now = lane(after, "Cutaways")[i];
      expect(shown(after, now.startTime)).toEqual(shown(cut, clip.startTime));
      expect(now.duration).toBeGreaterThan(clip.duration);
    });
    const [hook, cta] = after.textClips!;
    expect(hook).toMatchObject({ startTime: 0, duration: cut.textClips![0].duration });
    expect(cta.startTime + cta.duration).toBeCloseTo(total(after), 6);
    const [music] = lane(after, "Music");
    expect(music.startTime).toBe(0);
    expect(music.duration).toBeCloseTo(total(after), 6);
    expect(music.fade).toEqual(lane(cut, "Music")[0].fade);
  });
  it("is one step that undoes completely, and leaves locked tracks alone", () => {
    const back = applyTimelineToolEdits(after, invertTimelineToolEdits(plan.edits));
    expect(back.timeline.tracks).toEqual(cut.timeline.tracks);
    expect(back.timeline.subtitles).toEqual(cut.timeline.subtitles);
    expect(back.textClips).toEqual(cut.textClips);
    const locked = { ...cut, timeline: { ...cut.timeline, tracks: cut.timeline.tracks.map((track) => track.name === "Cutaways" ? { ...track, locked: true } : track) } };
    expect(lane(applyTimelineToolEdits(locked, planSofterCuts(locked, limits, 0.6).plan.edits), "Cutaways")).toEqual(lane(cut, "Cutaways"));
  });
  it("says so when there is no footage left to show", () => {
    const tight = buildFirstCut(project([media("a", 3)]), planFirstCut([entry("a", 3)], { goal: "", targetDuration: 3, pacing: "calm", approach: "montage" }), { name: "Cut", settings: { width: 1920, height: 1080 } }).project;
    const full = { ...tight, timeline: { ...tight.timeline, tracks: tight.timeline.tracks.map((track) => ({ ...track, clips: track.clips.map((clip) => ({ ...clip, inPoint: 0, outPoint: 3, duration: 3 })) })) } };
    expect(() => planSofterCuts(full, new Map(), 1)).toThrow(/already show all the footage/);
  });
});

describe("changing one clip's range", () => {
  it("moves what follows and drops only the captions of words that were cut", () => {
    const [, second] = lane(cut, "Main"), third = lane(cut, "Main")[2];
    // At the end of a word, so that none is left half said.
    const outPoint = talk.transcript.words.find((word) => word.end >= second.inPoint + second.duration / 2)!.end;
    const after = applyTimelineToolEdits(cut, planRetimeClips(cut, second.trackId, new Map([[second.id, { inPoint: second.inPoint, outPoint }]]), "Trim").edits);
    tidy(after);
    expect(lane(after, "Main")[2].startTime).toBeLessThan(third.startTime - 0.5);
    const left = spoken(after), all = spoken(cut);
    expect(left.length).toBeLessThan(all.length);
    expect(left).toEqual(all.filter(([, clip, source]) => clip !== second.id || Number(source) <= outPoint));
    for (const cue of after.timeline.subtitles) expect(cue.text.split(" ")).toHaveLength(cue.words!.length);
  });
  it("refuses a range that the source does not have", () => {
    const last = lane(cut, "Main").filter((clip) => clip.mediaId === "talk").at(-1)!;
    expect(() => planRetimeClips(cut, last.trackId, new Map([[last.id, { inPoint: last.inPoint, outPoint: talk.end + 5 }]]), "Trim")).toThrow(/not long enough/);
  });
});
