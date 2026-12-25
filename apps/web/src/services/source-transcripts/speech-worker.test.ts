import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepSpeechModel, withSpeechWorker } from "./speech-worker";

const made: FakeWorker[] = [];
class FakeWorker { stopped = false; constructor() { made.push(this); } terminate() { this.stopped = true; } }
const use = (model: "accurate" | "fast" = "accurate") => withSpeechWorker(model, async (_worker, loaded) => loaded);

beforeEach(() => { made.length = 0; vi.stubGlobal("Worker", FakeWorker); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("speech worker", () => {
  it("loads the model once for several clips and lets go of it afterwards", async () => {
    expect(await keepSpeechModel(async () => [await use(), await use(), await use()])).toEqual([false, true, true]);
    expect(made.map((w) => w.stopped)).toEqual([true]);
    expect(await use()).toBe(false);
    expect(made.map((w) => w.stopped)).toEqual([true, true]);
  });
  it("does not go on with a worker that failed or was cancelled, or that has another model", async () => {
    await keepSpeechModel(async () => {
      await use();
      await expect(withSpeechWorker("accurate", async () => { throw new Error("out of memory"); })).rejects.toThrow("out of memory");
      expect(made.map((w) => w.stopped)).toEqual([true]);
      expect([await use(), await use("fast")]).toEqual([false, false]);
      expect(made.map((w) => w.stopped)).toEqual([true, true, false]);
    });
    expect(made.every((w) => w.stopped)).toBe(true);
  });
  it("gives two clips at the same time a worker each", async () => {
    await keepSpeechModel(async () => {
      expect(await Promise.all([use(), use()])).toEqual([false, false]);
      expect(await use()).toBe(true);
    });
    expect(made).toHaveLength(2);
    expect(made.every((w) => w.stopped)).toBe(true);
  });
});
