import { describe, expect, it } from "vitest";
import { searchFootage, stem } from "./footage-search";
import { analysis, entry, note, shot, speak } from "./test-fixtures";

const talk = speak(["Welcome to Bright Panes window cleaning.", "We clean every window by hand.", "Call us today for a free quote."]);
const entries = [
  entry("intro", 12, { mediaName: "intro_take2.mp4", transcript: talk.transcript }),
  entry("job", 20, {
    mediaName: "GX0101.mp4",
    analysis: analysis(20, {
      shots: [shot(0, 8, { issues: ["dark"], quality: 0.3 }), shot(8, 20, { motionLevel: "active" })],
      notes: [note(0, 8, "Dirty glass before cleaning", ["before", "window"]), note(8, 20, "Spotless glass after the job, reflections of trees", ["after", "result"])],
    }),
  }),
  entry("music", 60, { mediaName: "upbeat.mp3", mediaType: "audio", analysis: null }),
];

describe("searchFootage", () => {
  it("folds word forms together", () => {
    expect(new Set(["clean", "cleans", "cleaned", "cleaning"].map(stem)).size).toBe(1);
    expect(stem("cutting")).toBe(stem("cut"));
    expect(stem("glass")).toBe("glass");
  });
  it("finds speech with the exact source range", () => {
    const [hit] = searchFootage(entries, "where they mention the free quotes");
    expect(hit).toMatchObject({ mediaId: "intro", kind: "speech", text: "Call us today for a free quote." });
    expect(hit.start).toBeCloseTo(talk.cues[2].startTime);
    expect(hit.end).toBeCloseTo(talk.cues[2].endTime);
  });
  it("finds described pictures and measured properties", () => {
    expect(searchFootage(entries, "before shot of the dirty window")[0]).toMatchObject({ mediaId: "job", kind: "note", start: 0, end: 8 });
    expect(searchFootage(entries, "after result")[0]).toMatchObject({ mediaId: "job", start: 8 });
    expect(searchFootage(entries, "dark")[0]).toMatchObject({ mediaId: "job", kind: "shot", start: 0, text: "Measured: dark" });
  });
  it("finds files by name, scopes by media, drops low quality and never invents a match", () => {
    expect(searchFootage(entries, "upbeat")[0]).toMatchObject({ mediaId: "music", kind: "name" });
    expect(searchFootage(entries, "window", { mediaIds: ["job"] }).every((h) => h.mediaId === "job")).toBe(true);
    expect(searchFootage(entries, "dirty", { minQuality: 0.5 })).toEqual([]);
    expect(searchFootage(entries, "giraffe")).toEqual([]);
    expect(searchFootage(entries, "the of and")).toEqual([]);
  });
});
