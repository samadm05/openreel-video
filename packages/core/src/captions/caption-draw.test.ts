import { describe, expect, it } from "vitest";
import type { CaptionAnimationStyle, Subtitle } from "../types/timeline";
import { drawCaption } from "./caption-layout";

interface Drawn { readonly text: string; readonly fill: string; readonly alpha: number; readonly scale: number; readonly x: number; readonly y: number; readonly blur: number }

/** What each word looks like on the canvas at one moment. */
const drawnAt = (subtitle: Subtitle, time?: number, size: { width?: number; height?: number; frame?: number } = {}): Drawn[] => {
  const out: Drawn[] = [];
  let state = { fillStyle: "", globalAlpha: 1, scale: 1, shadowBlur: 0, x: 0, y: 0 };
  const stack: (typeof state)[] = [];
  const ctx = {
    get fillStyle() { return state.fillStyle; },
    set fillStyle(value: string) { state.fillStyle = value; },
    get globalAlpha() { return state.globalAlpha; },
    set globalAlpha(value: number) { state.globalAlpha = value; },
    save: () => { stack.push({ ...state }); },
    restore: () => { state = stack.pop()!; },
    get shadowBlur() { return state.shadowBlur; },
    set shadowBlur(value: number) { state.shadowBlur = value; },
    translate: (x: number, y: number) => { state.x += x * state.scale; state.y += y * state.scale; },
    scale: (x: number) => { state.scale *= x; },
    fillRect: () => undefined,
    strokeText: () => undefined,
    fillText: (text: string, x: number, y: number) => { out.push({ text, fill: state.fillStyle, alpha: state.globalAlpha, scale: state.scale, x: state.x + x * state.scale, y: state.y + y * state.scale, blur: state.shadowBlur }); },
    measureText: (text: string) => ({ width: text.length * 10 }),
  } as unknown as CanvasRenderingContext2D;
  drawCaption(ctx, subtitle, size.width ?? 1000, size.height ?? 500, time, size.frame);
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

  it("keeps a visible space beside the word that grows", () => {
    const long = cue("word-highlight", { text: "a tremendously good", words: ["a", "tremendously", "good"].map((text, i) => ({ text, startTime: i, endTime: i + 1 })) });
    for (const time of [0.5, 1.5, 2.5]) {
      const words = drawnAt(long, time);
      expect(Math.max(...words.map((w) => w.scale))).toBeGreaterThan(1);
      words.slice(1).forEach((word, i) => {
        const before = words[i], end = before.x + before.text.length * 10 * before.scale;
        expect(word.x - end, `${before.text} ${word.text} at ${time}`).toBeGreaterThanOrEqual(6);
      });
    }
  });

  it("keeps its size in the picture when the canvas is smaller or larger than the sequence", () => {
    const shaded = cue("word-highlight", { style: { ...cue().style!, shadowColor: "#000", shadowBlur: 8 } });
    for (const subtitle of [shaded, { ...shaded, animationStyle: undefined }]) {
      const full = drawnAt(subtitle, 1.5);
      for (const scale of [0.25, 2]) drawnAt(subtitle, 1.5, { width: 1000 * scale, height: 500 * scale, frame: 500 }).forEach((word, i) => {
        expect(word).toMatchObject({ text: full[i].text, fill: full[i].fill });
        expect(word.scale).toBeCloseTo(full[i].scale * scale, 6);
        expect(word.x).toBeCloseTo(full[i].x * scale, 6);
        expect(word.y).toBeCloseTo(full[i].y * scale, 6);
        expect(word.blur).toBeCloseTo(8 * scale, 6);
      });
    }
  });

  it("keeps each word on its own line when the caption wraps", () => {
    const wrapped = cue("word-highlight", { style: { ...cue().style!, fontSize: 20 }, text: "one two three" });
    const words = drawnAt({ ...wrapped, cueSettings: { size: 10 } } as Subtitle, 0.5);
    expect(words.map((w) => w.text)).toEqual(["one", "two", "three"]);
  });

  it("draws key words in the highlight colour in a still caption, on every line and without shading its neighbours", () => {
    const words = cue().words!.map((w, i) => (i === 1 ? { ...w, emphasis: true } : w));
    const colours = [["one", "#ffffff"], ["two", "#ff6a00"], ["three", "#ffffff"]];
    for (const time of [0.5, 2.5, undefined]) expect(drawnAt(cue(undefined, { words }), time).map((w) => [w.text, w.fill])).toEqual(colours);
    const broken = drawnAt(cue("none", { words, text: "one\ntwo three" }), 1);
    expect(broken.map((w) => [w.text, w.fill])).toEqual(colours);
    expect(broken[1].y).toBeGreaterThan(broken[0].y);
    // With a shadow, all words are filled again on top of all shadows.
    const shaded = drawnAt(cue("none", { words, style: { ...cue().style!, shadowColor: "#000000", shadowBlur: 8 } }), 1);
    expect(shaded.map((w) => [w.text, w.blur])).toEqual([["one", 8], ["two", 8], ["three", 8], ["one", 0], ["two", 0], ["three", 0]]);
    // Text that no longer matches its words is drawn as it was written.
    expect(drawnAt(cue("none", { words, text: "something else" }), 1).map((w) => w.text)).toEqual(["something else"]);
  });

  it("keeps the colour of key words while other words are lit", () => {
    const words = cue().words!.map((w, i) => (i === 2 ? { ...w, emphasis: true } : w));
    expect(drawnAt(cue("word-highlight", { words }), 0.5).map((w) => w.fill)).toEqual(["#ff6a00", "#ffffff", "#ff6a00"]);
    expect(drawnAt(cue("typewriter", { words }), 2.5).map((w) => w.fill)).toEqual(["#ffffff", "#ffffff", "#ff6a00"]);
  });
});
