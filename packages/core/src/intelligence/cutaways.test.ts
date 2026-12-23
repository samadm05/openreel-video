import { describe, expect, it } from "vitest";
import { placeCutaways, type CutawayCandidate } from "./cutaways";
import { footageTerms } from "./footage-search";

const picture = (name: string, change: Partial<CutawayCandidate> = {}): CutawayCandidate => ({ duration: 2, terms: new Set(footageTerms(name)), source: name, rank: 0, ...change });
/** One word every half second. */
const say = (text: string) => text.split(" ").map((word, i) => ({ text: word, start: i / 2 }));
const slots = { from: 3, to: 28, gap: 6 };
const separate = (placed: readonly { start: number; duration: number }[]) => placed.every((p, i) => i === 0 || p.start >= placed[i - 1].start + placed[i - 1].duration - 1e-9);

describe("placeCutaways", () => {
  // "ladder" is spoken at 7 s and "squeegee" at 16 s.
  const words = say("we have done this for years and people often ask us first what ladder we bring along to every house but the real secret is an old family trick and a rubber squeegee that we never leave at home because it matters so much");
  const at = (word: string) => words.find((w) => w.text === word)!.start;

  it("shows a picture as the words mention it, whatever order the pictures come in", () => {
    const placed = placeCutaways([picture("squeegee closeup"), picture("tall ladder")], words, slots);
    expect(placed.map((p) => [p.index, p.said])).toEqual([[1, ["ladder"]], [0, ["squeegee"]]]);
    placed.forEach((p) => expect(at(p.said[0]) - p.start).toBeCloseTo(0.15, 5));
  });

  it("fills the long stretches in between with pictures nobody mentions, without overlaps", () => {
    const placed = placeCutaways([picture("squeegee"), picture("van"), picture("garden"), picture("street")], words, slots);
    expect(placed.find((p) => p.index === 0)!.start).toBeCloseTo(at("squeegee") - 0.15, 5);
    expect(placed.length).toBeGreaterThan(2);
    expect(placed[0].start).toBe(3);
    expect(separate(placed)).toBe(true);
    expect(placed.every((p) => p.start >= slots.from && p.start + p.duration <= slots.to)).toBe(true);
  });

  it("spaces pictures evenly when nothing is known about them", () => {
    const placed = placeCutaways([picture("C0001"), picture("IMG 2041"), picture("clip final")], words, slots);
    expect(placed.map((p) => [p.index, p.start, p.said])).toEqual([[0, 3, []], [1, 11, []], [2, 19, []]]);
  });

  it("ignores words that single out neither a picture nor a moment", () => {
    const often = say("windows are great and windows are clean and windows are bright and windows are the thing people see first when windows are right at the front of any house on any street");
    const placed = placeCutaways([picture("window one"), picture("window two")], often, { ...slots, to: 16 });
    expect(placed.every((p) => p.said.length === 0)).toBe(true);
  });

  it("does not use a mention that comes before or after the space for cutaways", () => {
    const early = say("ladder work is hard and it takes a long while to learn how to do it well enough");
    expect(placeCutaways([picture("ladder")], early, { from: 4, to: 7, gap: 6 })).toEqual([{ index: 0, start: 4, duration: 2, said: [] }]);
    expect(placeCutaways([picture("ladder")], early, { from: 4, to: 5, gap: 6 })).toEqual([]);
  });

  it("keeps the problem before the result even when the words come the other way round", () => {
    const reversed = say("so in the end everything was really sparkling as you would hope from us and yet it all started out so very filthy that nobody could believe it was the same house and that is why we do it");
    const placed = placeCutaways([picture("sparkling", { rank: 2 }), picture("filthy", { rank: 0 })], reversed, { ...slots, to: 18 });
    expect(placed.map((p) => p.index)).toEqual([1, 0]);
  });
});
