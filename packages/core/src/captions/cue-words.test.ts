import { describe, expect, it } from "vitest";
import type { Subtitle } from "../types/timeline";
import { withCaptionText } from "./cue-words";

const cue: Subtitle = {
  id: "c", text: "at Towers and Table today", startTime: 10, endTime: 12.5,
  words: [["at", 10, 10.2], ["Towers", 10.2, 10.8, true], ["and", 10.8, 11, true], ["Table", 11, 11.6, true], ["today", 11.8, 12.5]].map(([text, startTime, endTime, emphasis]) =>
    ({ text: text as string, startTime: startTime as number, endTime: endTime as number, ...(emphasis ? { emphasis: true } : {}) })),
};
const words = (c: Subtitle) => c.words!.map((w) => w.text);

describe("withCaptionText", () => {
  it("gives a corrected word the time and look of the one it replaces", () => {
    const next = withCaptionText(cue, "at Flowers and Table today");
    expect(next.text).toBe("at Flowers and Table today");
    expect(next.words![1]).toEqual({ text: "Flowers", startTime: 10.2, endTime: 10.8, emphasis: true });
    expect(next.words!.filter((_, i) => i !== 1)).toEqual(cue.words!.filter((_, i) => i !== 1));
  });
  it("shares the time when the number of words changes", () => {
    const next = withCaptionText(cue, "at Tables today");
    expect(next.words).toEqual([cue.words![0], { text: "Tables", startTime: 10.2, endTime: 11.6, emphasis: true }, cue.words![4]]);
    const longer = withCaptionText(cue, "at the old Towers and Table today");
    expect(words(longer)).toEqual(["at", "the", "old", "Towers", "and", "Table", "today"]);
    longer.words!.slice(1).forEach((w, i) => { expect(w.startTime).toBeGreaterThanOrEqual(longer.words![i].endTime - 1e-9); expect(w.endTime).toBeGreaterThan(w.startTime); });
  });
  it("survives a caption that is cleared and typed again letter by letter", () => {
    let next = withCaptionText(cue, "");
    expect(next.words).toEqual([]);
    for (const text of ["at", "at ", "at T", "at Tables", "at Tables now"]) next = withCaptionText({ ...next, words: next.words?.length ? next.words : undefined }, text);
    expect(next.text).toBe("at Tables now");
    let typed: Subtitle = cue;
    for (const text of ["at and Table today", "at F and Table today", "at Flowers and Table today"]) typed = withCaptionText(typed, text);
    expect(typed.words![1]).toMatchObject({ text: "Flowers", startTime: 10.2, endTime: 10.8 });
  });
  it("leaves a caption without word times alone", () => {
    expect(withCaptionText({ id: "p", text: "plain", startTime: 0, endTime: 1 }, "other")).toEqual({ id: "p", text: "other", startTime: 0, endTime: 1 });
  });
});
