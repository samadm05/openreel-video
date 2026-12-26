import { describe, expect, it, vi } from "vitest";
import webPackage from "../../package.json";
import { addMissedSpeech, cropAttentionToSound, CROPS_TOO_LATE, phrasesFromWords, phrasesWithoutWords, wordTimesHold, type WhisperPhrase } from "./whisper-words";

const word = (text: string, start: number | null, end: number | null) => ({ text, timestamp: [start, end] as const });

describe("phrasesFromWords", () => {
  it("groups words into sentences and breaks at pauses, in recording time", () => {
    const phrases = phrasesFromWords([word(" We", 0.2, 0.4), word(" clean", 0.4, 0.8), word(" windows.", 0.8, 1.4), word(" By", 1.5, 1.7), word(" hand", 1.7, 2), word(" and", 3.5, 3.7), word(" fast", 3.7, 4)], 10, 5);
    expect(phrases.map((p) => p.text)).toEqual(["We clean windows.", "By hand", "and fast"]);
    expect(phrases[0].timestamp).toEqual([10.2, 11.4]);
    expect(phrases[2].words).toEqual([{ text: "and", start: 13.5, end: 13.7 }, { text: "fast", start: 13.7, end: 14 }]);
  });

  it("repairs missing, reversed and overlapping times", () => {
    const [{ words }] = phrasesFromWords([word(" one", 1, 1.6), word(" two", 1.4, 1.3), word(" three", null, null), word(" four", 9, 12)], 0, 4);
    words!.forEach((w, i) => {
      expect(w.end).toBeGreaterThan(w.start);
      expect(w.end).toBeLessThanOrEqual(4);
      if (i > 0) expect(w.start).toBeGreaterThanOrEqual(words![i - 1].end - 1e-9);
    });
  });

  it("joins stray punctuation to its word and keeps languages without spaces together", () => {
    expect(phrasesFromWords([word(" Really", 0, 0.5), word("?", 0.5, 0.5), word(" Yes", 0.6, 1)], 0, 2).map((p) => p.text)).toEqual(["Really?", "Yes"]);
    expect(phrasesFromWords([word("窓", 0, 0.5), word("を", 0.5, 0.7), word("拭く。", 0.7, 1.2)], 0, 2)[0].text).toBe("窓を拭く。");
  });

  it("narrows words to where they are heard before it looks for pauses", () => {
    const heard = (start: number, end: number): [number, number] => (start === 21 ? [22, end] : [start, end]);
    const phrases = phrasesFromWords([word(" done", 0.5, 1), word(" next", 1, 2.5)], 20, 4, heard);
    expect(phrases.map((p) => p.timestamp)).toEqual([[20.5, 21], [22, 22.5]]);
    expect(phrasesFromWords([word(" odd", 1, 2)], 0, 4, () => [1.5, 1.5])[0].timestamp).toEqual([1, 2]);
  });

  it("returns nothing for nothing", () => {
    expect(phrasesFromWords([word("  ", 0, 1)], 0, 2)).toEqual([]);
  });
});

describe("cropAttentionToSound", () => {
  it("aligns words to the length of the piece, in the 20 ms steps of the attention", () => {
    const align = vi.fn();
    const model = { _extract_token_timestamps: align };
    cropAttentionToSound(model);
    model._extract_token_timestamps("outputs", "heads", 760);
    model._extract_token_timestamps("outputs", "heads", null, 0.02);
    expect(align.mock.calls).toEqual([["outputs", "heads", 380, undefined], ["outputs", "heads", null, 0.02]]);
  });
  it("is checked again when the library changes", () => {
    // After an upgrade: does _extract_token_timestamps still crop to num_frames instead of half of it?
    expect(webPackage.dependencies["@huggingface/transformers"]).toBe(CROPS_TOO_LATE);
  });
});

describe("wordTimesHold", () => {
  const line = (starts: Array<number | null>) => starts.map((start, i) => word(` w${i}`, start, start === null ? null : start + 0.2));
  it("accepts ordinary and fast speech, and a few words at one moment", () => {
    expect(wordTimesHold(line([0, 0.3, 0.6, 0.9, 1.2, 1.5, 1.8, 2.1]), 5)).toBe(true);
    expect(wordTimesHold(line(Array.from({ length: 20 }, (_, i) => i * 0.15)), 5)).toBe(true);
    expect(wordTimesHold(line([0, 0, 0]), 5)).toBe(true);
    expect(wordTimesHold([], 5)).toBe(true);
  });
  it("rejects words that all fall at one moment, after the end, or nowhere", () => {
    expect(wordTimesHold(line(Array.from({ length: 21 }, () => 17.98)), 18)).toBe(false);
    expect(wordTimesHold(line(Array.from({ length: 21 }, () => 29.98)), 18)).toBe(false);
    expect(wordTimesHold(line(Array.from({ length: 21 }, () => null)), 18)).toBe(false);
    expect(wordTimesHold(line([0, 0.4, 0.8, 1.2, 1.6, 2, ...Array.from({ length: 12 }, () => 9)]), 18)).toBe(false);
  });
  it("rejects a few words at the very end, which is all that was left of fifteen seconds of speech", () => {
    expect(wordTimesHold(line([15.1, 15.1, 15.1, 15.1, 15.1]), 15.1)).toBe(false);
    expect(wordTimesHold(line([null, null]), 12)).toBe(false);
    expect(wordTimesHold(line([1.2, 1.6, 14.9]), 15)).toBe(true);
  });
});

it("phrasesWithoutWords keeps phrases inside their piece and claims no word times", () => {
  expect(phrasesWithoutWords([{ text: " Hello there.", timestamp: [0, 2] }, { text: " Bye", timestamp: [2, null] }], 30, 4)).toEqual([
    { text: "Hello there.", timestamp: [30, 32] }, { text: "Bye", timestamp: [32, 34] },
  ]);
});

describe("addMissedSpeech", () => {
  /** A phrase of evenly spoken words. */
  const said = (text: string, start: number, end: number): WhisperPhrase => {
    const texts = text.split(" "), each = (end - start) / texts.length;
    return { text, timestamp: [start, end], words: texts.map((t, i) => ({ text: t, start: start + i * each, end: start + (i + 1) * each })) };
  };
  const late = [said("Today we are out here at the harbor.", 39.3, 41.2)];

  it("listens again to a beginning that gave no words, and puts what was said there first", async () => {
    const hear = vi.fn(async (start: number) => [said("What is up everyone, my name is Robin.", start + 1.2, start + 4.2), said("Today we clean windows.", start + 4.4, start + 7)]);
    const phrases = await addMissedSpeech(late, 30, 42, hear);
    expect(hear.mock.calls).toEqual([[30, 39.3]]);
    expect(phrases.map((p) => p.text)).toEqual(["What is up everyone, my name is Robin.", "Today we clean windows.", "Today we are out here at the harbor."]);
  });
  it("listens again between and after words too, but not to ordinary pauses", async () => {
    const hear = vi.fn(async () => []);
    await addMissedSpeech([said("We wash every window.", 1, 3), said("By hand.", 6, 7), said("Call us today.", 12, 13)], 0, 20, hear);
    expect(hear.mock.calls).toEqual([[7, 12], [13, 20]]);
  });
  it("adds nothing when the gap holds noise", async () => {
    for (const noise of [[], [said("*sad music*", 36, 36.4)], [said("Okay.", 38, 38.3)], [said("Thank you for watching.", 38, 38.9)]]) expect(await addMissedSpeech(late, 30, 42, async () => noise)).toEqual(late);
  });
  it("leaves a piece alone in which nobody speaks", async () => {
    const hear = vi.fn(async () => []), humming = [said("*Humming*", 5.4, 6)];
    expect(await addMissedSpeech(humming, 0, 9, hear)).toEqual(humming);
    expect(hear).not.toHaveBeenCalled();
  });
});
