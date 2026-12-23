import { describe, expect, it, vi } from "vitest";
import type { MediaItem, Project, SubjectDetector } from "@openreel/core";
import type { FirstCutSegment } from "@openreel/core/intelligence";
import { findPeople, framePeople, sampleTimes } from "./people-framing";

const item = (id: string, type: MediaItem["type"] = "video", width = 1920, height = 1080) => ({ id, name: `${id}.mp4`, type, metadata: { duration: 20, width, height } }) as unknown as MediaItem;
const project = { settings: { width: 1080, height: 1920 }, mediaLibrary: { items: [item("talk"), item("phone", "video", 1080, 1920), item("photo", "image")] } } as unknown as Project;
const range = (mediaId: string, sourceStart: number, sourceEnd: number): FirstCutSegment =>
  ({ mediaId, mediaType: "video", sourceStart, sourceEnd, start: 0, duration: sourceEnd - sourceStart, role: "body", layer: "main", keepAudio: true, reason: "" });
const VERTICAL = { width: 1080, height: 1920 };
const at = (cx: number) => ({ cx, cy: 0.5, width: 0.2, height: 0.8, area: 0.1 });
const camera = () => {
  const close = vi.fn(), bitmapClose = vi.fn(), times: number[] = [];
  return { close, bitmapClose, times, frames: vi.fn(async () => ({ at: async (time: number) => { times.push(time); return { width: 512, height: 288, close: bitmapClose } as unknown as ImageBitmap; }, close })) };
};

describe("finding people for a cut", () => {
  it("looks only at ranges that lose part of the picture, once each, in source order", async () => {
    const source = camera();
    const detector = vi.fn<Parameters<SubjectDetector>, ReturnType<SubjectDetector>>(async () => at(0.8));
    const result = await findPeople(project, [range("talk", 8, 10), range("talk", 2, 4), range("talk", 2, 4), range("phone", 0, 3)], VERTICAL, { detector, frames: source.frames });
    expect(result).toMatchObject({ cropped: 2, framed: 2 });
    expect(result.problem).toBeUndefined();
    expect(source.frames).toHaveBeenCalledOnce();
    expect(source.times).toEqual([...source.times].sort((a, b) => a - b));
    expect(Math.min(...source.times)).toBe(2);
    expect(Math.max(...source.times)).toBeLessThan(10);
    expect(source.bitmapClose).toHaveBeenCalledTimes(source.times.length);
    expect(source.close).toHaveBeenCalledOnce();
  });

  it("looks at a photo once", async () => {
    const source = camera();
    const result = await findPeople(project, [range("photo", 0, 3)], VERTICAL, { detector: async () => at(0.2), frames: source.frames });
    expect(source.times).toEqual([0]);
    expect(result.framed).toBe(1);
  });

  it("says so and centres everything when the person model cannot be loaded", async () => {
    const result = await findPeople(project, [range("talk", 0, 2)], VERTICAL, { detector: null });
    expect(result).toMatchObject({ cropped: 1, framed: 0 });
    expect(result.framing.size).toBe(0);
    expect(result.problem).toMatch(/could not be loaded/);
  });

  it("centres everything when detection fails half way, and names files it could not read", async () => {
    let calls = 0;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failing = await findPeople(project, [range("talk", 0, 4)], VERTICAL, { detector: async () => { if (++calls > 2) throw new Error("lost"); return at(0.8); }, frames: camera().frames });
    warn.mockRestore();
    expect(failing.framing.size).toBe(0);
    expect(failing.problem).toMatch(/failed/);
    const unread = await findPeople(project, [range("talk", 0, 4)], VERTICAL, { detector: async () => at(0.8), frames: async () => null });
    expect(unread.problem).toContain("talk.mp4");
  });

  it("stops when cancelled and releases the decoder", async () => {
    const controller = new AbortController(), source = camera();
    const detector: SubjectDetector = async () => { controller.abort(); return at(0.8); };
    await expect(findPeople(project, [range("talk", 0, 4)], VERTICAL, { detector, frames: source.frames, signal: controller.signal })).rejects.toThrow();
    expect(source.close).toHaveBeenCalledOnce();
  });

  it("does not look when turned off or when the whole picture is shown", async () => {
    const source = camera(), cuts = [{ segments: [range("talk", 0, 4)] }], options = { detector: async () => at(0.8), frames: source.frames };
    expect((await framePeople(project, { aspect: "9:16", captions: null, followPeople: false }, cuts, options)).framed).toBe(0);
    expect((await framePeople(project, { aspect: "9:16", captions: null, fitMode: "contain" }, cuts, options)).framed).toBe(0);
    expect((await framePeople(project, { aspect: "16:9", captions: null }, cuts, options)).cropped).toBe(0);
    expect(source.frames).not.toHaveBeenCalled();
    expect((await framePeople(project, { aspect: "9:16", captions: null }, cuts, options)).framed).toBe(1);
  });

  it("samples short ranges at both ends", () => {
    expect(sampleTimes(0.4)).toHaveLength(2);
    expect(sampleTimes(4)).toHaveLength(9);
    expect(sampleTimes(4)[8]).toBeCloseTo(3.95);
  });
});
