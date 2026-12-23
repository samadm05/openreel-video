import { describe, expect, it } from "vitest";
import { analyzeAudioActivity, silenceCuts } from "./audio-activity";
import { frameDifference, measureFrame } from "./frame-metrics";
import { buildShots, shotRanges } from "./shots";
import { analysis, checker, note, solid } from "./test-fixtures";
import { createFootageNote, mergeFootageNotes, parseMediaAnalysis } from "./types";

const RATE = 8000;
const audio = (parts: readonly [seconds: number, amplitude: number][]) => {
  const out: number[] = [];
  for (const [seconds, amplitude] of parts) for (let i = 0; i < seconds * RATE; i++) out.push(Math.sin(out.length * 0.35) * amplitude + (out.length % 7 - 3) * 0.0002);
  return [Float32Array.from(out)];
};

describe("frame metrics", () => {
  it("measures exposure, clipping, colour and detail", () => {
    expect(measureFrame(solid(16, 16, [0, 0, 0]))).toMatchObject({ luma: 0, shadows: 1, sharpness: 0 });
    expect(measureFrame(solid(16, 16, [255, 255, 255])).highlights).toBe(1);
    expect(measureFrame(solid(16, 16, [255, 0, 0])).saturation).toBeCloseTo(1);
    const fine = measureFrame(checker(32, 32, 1)), coarse = measureFrame(checker(32, 32, 8));
    expect(fine.sharpness).toBeGreaterThan(coarse.sharpness);
    expect(fine.contrast).toBeCloseTo(coarse.contrast, 1);
  });
  it("does not call a low-contrast picture soft just because its contrast is low", () => {
    const strong = measureFrame(checker(32, 32, 2, 20, 235)), faint = measureFrame(checker(32, 32, 2, 110, 145));
    expect(faint.sharpness).toBeCloseTo(strong.sharpness, 1);
  });
  it("measures change between frames", () => {
    expect(frameDifference(solid(8, 8, [0, 0, 0]), solid(8, 8, [255, 255, 255]))).toBeCloseTo(1);
    expect(frameDifference(checker(8, 8, 2), checker(8, 8, 2))).toBe(0);
  });
});

describe("shots", () => {
  const sample = (time: number, change: object = {}) => ({ time, luma: 0.5, contrast: 0.4, saturation: 0.3, sharpness: 0.6, shadows: 0, highlights: 0, motion: 0.1, ...change });
  it("splits at boundaries but never into unusably short pieces", () => {
    expect(shotRanges([2, 2.1, 5, 9.9, 40, -1], 10)).toEqual([{ start: 0, end: 2 }, { start: 2, end: 5 }, { start: 5, end: 10 }]);
    expect(shotRanges([], 0)).toEqual([]);
  });
  it("describes exposure, softness and motion per shot, ignoring the jump at a cut", () => {
    const samples = [
      sample(0), sample(1), sample(1.9),
      sample(2, { luma: 0.05, motion: 5 }), sample(3, { luma: 0.05, motion: 0.01 }), sample(3.9, { luma: 0.05, motion: 0.01 }),
      sample(4, { sharpness: 0.1, motion: 5 }), sample(5, { sharpness: 0.1, motion: 0.4 }), sample(6, { sharpness: 0.1, motion: 0.4 }),
      sample(6.5, { luma: 0, shadows: 1, contrast: 0, sharpness: 0 }), sample(7.5, { luma: 0, shadows: 1, contrast: 0, sharpness: 0 }),
    ];
    const shots = buildShots(samples, [2, 4, 6.4], 8);
    expect(shots.map((s) => s.issues)).toEqual([[], ["dark"], ["soft"], ["black"]]);
    expect(shots.map((s) => s.motionLevel)).toEqual(["gentle", "still", "active", "gentle"]);
    expect(shots[0].quality).toBeGreaterThan(shots[1].quality);
    expect(shots[3].quality).toBe(0);
  });
});

describe("audio activity", () => {
  it("finds pauses relative to the recording's own noise floor, loud or quiet", () => {
    for (const gain of [1, 0.03]) {
      const result = analyzeAudioActivity(audio([[1, 0.5 * gain], [1, 0], [2, 0.5 * gain], [0.2, 0], [1, 0.4 * gain]]), RATE);
      expect(result.steady).toBe(false);
      expect(result.silences).toHaveLength(1);
      expect(result.silences[0].start).toBeCloseTo(1, 1);
      expect(result.silences[0].end).toBeCloseTo(2, 1);
      expect(result.activity).toHaveLength(2);
    }
  });
  it("flags a steady tone, and treats a silent file as silence", () => {
    const tone = analyzeAudioActivity(audio([[3, 0.3]]), RATE);
    expect(tone.steady).toBe(true);
    expect(tone.silences).toEqual([]);
    const silent = analyzeAudioActivity([new Float32Array(RATE * 2)], RATE);
    expect(silent.activity).toEqual([]);
    expect(silent.silences).toEqual([{ start: 0, end: 2 }]);
    expect(analyzeAudioActivity([], RATE)).toMatchObject({ activity: [], silences: [] });
  });
  it("keeps breathing room around speech but trims the clip's own silent ends fully", () => {
    const cuts = silenceCuts([{ start: 0, end: 1 }, { start: 3, end: 3.4 }, { start: 5, end: 7 }, { start: 9, end: 12 }], { start: 0, end: 10 }, { minSilence: 0.5, padding: 0.1 });
    expect(cuts).toEqual([{ start: 0, end: 0.9 }, { start: 5.1, end: 6.9 }, { start: 9.1, end: 10 }]);
  });
});

describe("stored analysis", () => {
  it("round-trips a record and rejects damaged or outdated ones", () => {
    const record = analysis(10, { notes: [note(1, 2, "A window")] });
    expect(parseMediaAnalysis(JSON.parse(JSON.stringify(record)))).toEqual(record);
    for (const broken of [null, "x", { ...record, version: 0 }, { ...record, shots: [{ start: 1 }] }, { ...record, audio: {} }, { ...record, notes: [{ text: 1 }] }])
      expect(parseMediaAnalysis(broken)).toBeNull();
  });
  it("bounds notes and keeps the user's own when the AI describes the same range again", () => {
    expect(() => createFootageNote({ start: 11, text: "late", origin: "ai" }, 10, "n")).toThrow(/outside/);
    expect(() => createFootageNote({ start: 1, text: "  ", origin: "ai" }, 10, "n")).toThrow(/description/);
    const long = createFootageNote({ start: 9, end: 99, text: "x".repeat(999), tags: ["A", "a", " B  c "], origin: "ai" }, 10, "n");
    expect(long).toMatchObject({ end: 10, tags: ["a", "b c"] });
    expect(long.text).toHaveLength(400);
    const mine = { ...note(0, 5, "mine"), id: "u", origin: "user" as const };
    const merged = mergeFootageNotes([mine, note(1, 2, "old"), note(7, 8, "other")], [note(1, 3, "new one")]);
    expect(merged.map((n) => n.text)).toEqual(["mine", "new one", "other"]);
  });
});
