import { describe, expect, it } from "vitest";
import { planLevels, type SoundLevel } from "./levels";

const line = (key: string, mediaId = "talk", duration = 4) => ({ key, mediaId, duration });
const plan = (levels: Record<string, SoundLevel>, lines = [line("a"), line("b")], approach: "voiceover" | "talking" | "montage" = "voiceover") => planLevels(approach, lines, "song", new Map(Object.entries(levels)));
const db = (volume: number | null | undefined) => 20 * Math.log10(volume!);

describe("planLevels", () => {
  it("brings quiet speech to one level and sets the music just above it", () => {
    const { voice, music } = plan({ a: { lufs: -24, peakDb: -12 }, b: { lufs: -27, peakDb: -14 }, song: { lufs: -14, peakDb: -4 } });
    expect(-24 + db(voice.get("a"))).toBeCloseTo(-16, 1);
    expect(-27 + db(voice.get("b"))).toBeCloseTo(-16, 1);
    expect(-14 + db(music)).toBeCloseTo(-13, 1);
  });
  it("never turns speech up into distortion, and lets the music follow the voice down", () => {
    const { voice, music } = plan({ a: { lufs: -26, peakDb: -4 }, b: { lufs: -26, peakDb: -4 }, song: { lufs: -10, peakDb: -0.5 } });
    expect(db(voice.get("a"))).toBeCloseTo(2.5, 1);
    expect(-10 + db(music)).toBeCloseTo(-26 + 2.5 + 3, 1);
  });
  it("keeps lines of one recording within reach of each other, so the background does not jump", () => {
    const { voice } = plan({ a: { lufs: -20, peakDb: -10 }, b: { lufs: -40, peakDb: -30 } });
    // Mostly the loud line decides; the faint one gets six more than the recording as a whole.
    expect(db(voice.get("b"))! - db(voice.get("a"))!).toBeLessThan(10);
    expect(voice.get("b")).toBeLessThanOrEqual(4);
  });
  it("turns loud speech down", () => {
    expect(db(plan({ a: { lufs: -9, peakDb: 0 } }, [line("a")]).voice.get("a"))).toBeCloseTo(-7, 1);
  });
  it("keeps the music lower when the speaker talks all the way, and leaves a montage alone", () => {
    const levels = { a: { lufs: -16, peakDb: -3 }, song: { lufs: -16, peakDb: -6 } };
    expect(db(plan(levels, [line("a")], "talking").music)).toBeCloseTo(-4, 1);
    expect(plan(levels, [], "montage").music).toBeNull();
  });
  it("leaves out what was not measured or is silent", () => {
    const { voice, music } = plan({ a: { lufs: -Infinity, peakDb: -Infinity } });
    expect([voice.size, music]).toEqual([0, null]);
  });
});
