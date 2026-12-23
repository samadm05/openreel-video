import { describe, expect, it } from "vitest";
import type { CaptionAnimationStyle, Subtitle } from "../types/timeline";
import { drawCaption } from "./caption-layout";

interface Drawn { readonly text: string; readonly fill: string; readonly alpha: number; readonly scale: number }

/** What each word looks like on the canvas at one moment. */
const drawnAt = (subtitle: Subtitle, time?: number): Drawn[] => {
  const out: Drawn[] = [];
  let state = { fillStyle: "", globalAlpha: 1, scale: 1 };
  const stack: (typeof state)[] = [];
  const ctx = {
    get fillStyle() { return state.fillStyle; },
    set fillStyle(value: string) { state.fillStyle = value; },
    get globalAlpha() { return state.globalAlpha; },
    set globalAlpha(value: number) { state.globalAlpha = value; },
    save: () => { stack.push({ ...state }); },
    restore: () => { state = stack.pop()!; },
    translate: () => undefined,
    scale: (x: number) => { state.scale *= x; },
    fillRect: () => undefined,
    strokeText: () => undefined,
    fillText: (text: string) => { out.push({ text, fill: state.fillStyle, alpha: state.globalAlpha, scale: state.scale }); },
    measureText: (text: string) => ({ width: text.length * 10 }),
  } as unknown as CanvasRenderingContext2D;
  drawCaption(ctx, subtitle, 1000, 500, time);
  expect(stack).toHaveLength(0);
  return out;
};

const cue = (animationStyle?: CaptionAnimationStyle, extra: Partial<Subtitle> = {}): Subtitle => ({
  id: "cue", text: "one two three", startTime: 0, endTime: 3,
  words: ["one", "two", "three"].map((text, i) => ({ text, startTime: i, endTime: i + 1 })),
  style: { fontFamily: "Inter", fontSize: 20, color: "#ffffff", backgroundColor: "transparent", position: "bottom", highlightColor: "#ff6a00" },
  ...(animationStyle ? { animationStyle } : {}),
  ...extra,
});

describe("drawCaption", () => {
  it("lights the word being spoken and leaves the others in the caption colour", () => {
    expect(drawnAt(cue("word-highlight"), 1.5).map((w) => [w.text, w.fill])).toEqual([["one", "#ffffff"], ["two", "#ff6a00"], ["three", "#ffffff"]]);
    expect(drawnAt(cue("word-highlight"), 2.5).map((w) => w.fill)).toEqual(["#ffffff", "#ffffff", "#ff6a00"]);
  });

  it("follows the time for every other style", () => {
    expect(drawnAt(cue("word-by-word"), 1.5).map((w) => w.text)).toEqual(["two"]);
    expect(drawnAt(cue("typewriter"), 1.5).map((w) => w.text)).toEqual(["one", "two"]);
    expect(drawnAt(cue("karaoke"), 1.5).map((w) => w.fill)).toEqual(["#ff6a00", "#ff6a00", "rgba(255, 255, 255, 0.5)"]);
    const bounce = drawnAt(cue("bounce"), 1.05);
    expect(bounce[0].alpha).toBe(1);
    expect(bounce[1].alpha).toBeLessThan(1);
    expect(bounce[2].alpha).toBe(0);
  });

  it("draws whole lines for a static cue, a cue without word times, or when no time is given", () => {
    const line = [expect.objectContaining({ text: "one two three", fill: "#ffffff" })];
    expect(drawnAt(cue(), 1.5)).toEqual(line);
    expect(drawnAt(cue("none"), 1.5)).toEqual(line);
    expect(drawnAt(cue("karaoke", { words: undefined }), 1.5)).toEqual(line);
    expect(drawnAt(cue("karaoke"))).toEqual(line);
  });

  it("keeps each word on its own line when the caption wraps", () => {
    const wrapped = cue("word-highlight", { style: { ...cue().style!, fontSize: 20 }, text: "one two three" });
    const words = drawnAt({ ...wrapped, cueSettings: { size: 10 } } as Subtitle, 0.5);
    expect(words.map((w) => w.text)).toEqual(["one", "two", "three"]);
  });
});
