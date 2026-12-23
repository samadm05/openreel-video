import { describe, expect, it } from "vitest";
import type { Clip, Track } from "../types/timeline";
import type { AudioAnalysis } from "./types";
import { audibleClips, captionTimeline, planTimelineSilence } from "./timeline-speech";
import { media, project, speak } from "./test-fixtures";

const clip = (id: string, mediaId: string, startTime: number, duration: number, change: Partial<Clip> = {}): Clip => ({
  id, mediaId, trackId: "t", startTime, duration, inPoint: 0, outPoint: duration * (change.speed ?? 1), effects: [], audioEffects: [], volume: 1, keyframes: [],
  transform: { position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0, anchor: { x: 0.5, y: 0.5 }, opacity: 1 }, ...change,
});
const track = (id: string, type: Track["type"], clips: Clip[], change: Partial<Track> = {}): Track =>
  ({ id, type, name: id, clips: clips.map((c) => ({ ...c, trackId: id })), transitions: [], locked: false, hidden: false, muted: false, solo: false, ...change });
const withTracks = (tracks: Track[]) => {
  const base = project([media("talk", 20), media("other", 20), media("song", 60, "audio")]);
  return { ...base, timeline: { ...base.timeline, tracks, duration: 20 } };
};
const sound = (change: Partial<AudioAnalysis> = {}): AudioAnalysis => ({
  peakDb: -6, typicalDb: -18, noiseFloorDb: -60, thresholdDb: -40, steady: false,
  activity: [{ start: 1, end: 3 }, { start: 6, end: 9 }], silences: [{ start: 0, end: 1 }, { start: 3, end: 6 }, { start: 9, end: 20 }], ...change,
});

describe("audibleClips", () => {
  it("skips muted, silent and duplicate linked sound", () => {
    const p = withTracks([track("v", "video", [clip("a", "talk", 0, 5), clip("quiet", "talk", 5, 5, { volume: 0 })]), track("a1", "audio", [clip("a-sound", "talk", 0, 5)]), track("off", "audio", [clip("x", "other", 0, 5)], { muted: true })]);
    expect(audibleClips(p).map((p) => p.clip.id)).toEqual(["a"]);
    const solo = withTracks([track("v", "video", [clip("a", "talk", 0, 5)]), track("s", "audio", [clip("b", "other", 0, 5)], { solo: true })]);
    expect(audibleClips(solo).map((p) => p.clip.id)).toEqual(["b"]);
  });
});

describe("planTimelineSilence", () => {
  it("finds pauses in sequence time, keeps padding, and snaps inwards to whole frames", () => {
    const p = withTracks([track("v", "video", [clip("a", "talk", 10, 10)])]);
    const { ranges } = planTimelineSilence(p, new Map([["talk", sound()]]), { minSilence: 0.5, padding: 0.1 });
    expect(ranges).toHaveLength(3);
    expect(ranges[1].start).toBeGreaterThanOrEqual(13.1 - 1e-6);
    expect(ranges[1].start).toBeCloseTo(13.1, 1);
    expect(ranges[1].end).toBeCloseTo(15.9, 1);
    for (const r of ranges) { expect(r.start * 30).toBeCloseTo(Math.round(r.start * 30), 5); expect(r.end * 30).toBeCloseTo(Math.round(r.end * 30), 5); }
  });
  it("follows clip speed", () => {
    const p = withTracks([track("v", "video", [clip("a", "talk", 0, 5, { speed: 2 })])]);
    const { ranges } = planTimelineSilence(p, new Map([["talk", sound()]]), { minSilence: 0.5, padding: 0 });
    expect(ranges).toEqual([{ start: 0, end: 0.5 }, { start: 1.5, end: 3 }, { start: 4.5, end: 5 }].map((r) => ({ start: expect.closeTo(r.start, 5), end: expect.closeTo(r.end, 5) })));
  });
  it("does not cut while someone else is speaking, and reports the music it would shorten", () => {
    const p = withTracks([
      track("v", "video", [clip("a", "talk", 0, 10)]),
      track("a2", "audio", [clip("b", "other", 0, 10)]),
      track("m", "audio", [clip("bed", "song", 0, 10, { audioType: "music" })]),
    ]);
    const other = sound({ activity: [{ start: 3, end: 5 }], silences: [{ start: 0, end: 3 }, { start: 5, end: 20 }] });
    const plan = planTimelineSilence(p, new Map([["talk", sound()], ["other", other]]), { clipIds: ["a"], minSilence: 0.5, padding: 0 });
    expect(plan.ranges.some((r) => r.start < 5 - 1e-6 && r.end > 3 + 1e-6)).toBe(false);
    expect(plan.ranges.some((r) => Math.abs(r.start - 5) < 0.05 && Math.abs(r.end - 6) < 0.05)).toBe(true);
    expect(plan.bedClipIds).toEqual(["bed"]);
  });
  it("never treats silent b-roll or a steady bed as one long pause", () => {
    const p = withTracks([track("v", "video", [clip("broll", "talk", 0, 10), clip("hum", "other", 10, 10)])]);
    const plan = planTimelineSilence(p, new Map([["talk", sound({ activity: [], silences: [{ start: 0, end: 20 }] })], ["other", sound({ steady: true })]]));
    expect(plan.ranges).toEqual([]);
    expect(plan.skipped.map((s) => s.clipId)).toEqual(["broll", "hum"]);
  });
});

describe("captionTimeline", () => {
  it("captions what is heard and replaces only the captions under those clips", () => {
    const { transcript, end } = speak(["We clean every window by hand.", "Call us today."]);
    const base = withTracks([track("v", "video", [clip("a", "talk", 5, end)])]);
    const p = { ...base, timeline: { ...base.timeline, subtitles: [
      { id: "old", text: "old", startTime: 5.5, endTime: 6 }, { id: "far", text: "far", startTime: 18, endTime: 19 },
      { id: "fr", text: "Bonjour", startTime: 5.5, endTime: 6, captionTrackId: "fr" },
    ] } };
    const result = captionTimeline(p, new Map([["talk", transcript.words]]), { idPrefix: "n", maxWords: 3 });
    expect(result).toMatchObject({ replaced: 1, wordCount: 9 });
    expect(result.subtitles.map((s) => s.id)).toEqual(expect.arrayContaining(["far", "fr", "n-0"]));
    expect(result.subtitles.some((s) => s.id === "old")).toBe(false);
    expect(result.subtitles.find((s) => s.id === "n-0")).toMatchObject({ text: "We clean every", startTime: 5 });
  });
  it("ignores music clips even when they have words", () => {
    const { transcript } = speak(["La la la."]);
    const p = withTracks([track("m", "audio", [clip("bed", "song", 0, 10, { audioType: "music" })])]);
    expect(captionTimeline(p, new Map([["song", transcript.words]]), { idPrefix: "n" }).added).toBe(0);
  });
});
