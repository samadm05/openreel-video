import { describe, expect, it, vi } from "vitest";
import type { MediaItem, Project } from "@openreel/core";
import { framingKey, type FirstCutSegment } from "@openreel/core/intelligence";
import { measureLevels } from "./sound-levels";

const RATE = 16_000;
/** A tone whose level changes: [seconds, amplitude] after one another. */
function sound(...parts: [number, number][]): AudioBuffer {
  const data = new Float32Array(parts.reduce((sum, [seconds]) => sum + seconds * RATE, 0));
  let at = 0;
  for (const [seconds, amplitude] of parts) for (let i = 0; i < seconds * RATE; i++, at++) data[at] = amplitude * Math.sin((2 * Math.PI * 1000 * at) / RATE);
  return { sampleRate: RATE, length: data.length, duration: data.length / RATE, numberOfChannels: 1, getChannelData: () => data } as unknown as AudioBuffer;
}
const range = (mediaId: string, sourceStart: number, sourceEnd: number, keepAudio = true): FirstCutSegment =>
  ({ mediaId, mediaType: "video", sourceStart, sourceEnd, start: 0, duration: sourceEnd - sourceStart, role: "body", layer: "main", keepAudio, reason: "" });
const project = { mediaLibrary: { items: ["talk", "work", "song"].map((id) => ({ id })) } } as unknown as Project;

describe("measureLevels", () => {
  it("measures each spoken range by itself and the music as a whole, opening every file once", async () => {
    const quiet = range("talk", 0, 3), loud = range("talk", 3, 6);
    const decode = vi.fn(async (media: MediaItem) => (media.id === "song" ? sound([4, 0.5]) : sound([3, 0.05], [3, 0.5])));
    const levels = await measureLevels(project, { musicMediaId: "song" }, [{ segments: [quiet, loud, range("work", 0, 2, false)] }, { segments: [quiet] }], { decode });
    expect(decode.mock.calls.map(([media]) => media.id)).toEqual(["talk", "song"]);
    expect([...levels.keys()]).toEqual([framingKey(quiet), framingKey(loud), "song"]);
    expect(levels.get(framingKey(loud))!.lufs - levels.get(framingKey(quiet))!.lufs).toBeCloseTo(20, 0);
    expect(levels.get("song")!.peakDb).toBeCloseTo(-6, 0);
  });
  it("leaves out what cannot be decoded, and does nothing for a cut without its own sound", async () => {
    const decode = vi.fn(async (media: MediaItem) => { if (media.id === "talk") throw new Error("broken"); return sound([2, 0.5]); });
    expect([...(await measureLevels(project, { musicMediaId: "song" }, [{ segments: [range("talk", 0, 2)] }], { decode })).keys()]).toEqual(["song"]);
    decode.mockClear();
    expect((await measureLevels(project, { musicMediaId: "song" }, [{ segments: [range("work", 0, 2, false)] }], { decode })).size).toBe(0);
    expect(decode).not.toHaveBeenCalled();
  });
  it("stops when it is cancelled", async () => {
    await expect(measureLevels(project, {}, [{ segments: [range("talk", 0, 2)] }], { decode: async () => sound([2, 0.5]), signal: AbortSignal.abort() })).rejects.toThrow();
  });
});
