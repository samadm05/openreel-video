import { buildTranscript } from "@openreel/core";
import { expect, it } from "vitest";
import { chunksToCues } from "./transcribe";

it("keeps the word times the model heard, and marks them as estimated only when there are none", () => {
  const cues = chunksToCues([
    { text: "We clean", timestamp: [1, 2], words: [{ text: "We", start: 1, end: 1.7 }, { text: "clean", start: 1.7, end: 2 }] },
    { text: "by hand", timestamp: [3, 4] },
  ], 10, "st");
  const { words } = buildTranscript(cues);
  expect(words.map((w) => [w.text, w.start, w.estimated])).toEqual([["We", 1, false], ["clean", 1.7, false], ["by", 3, true], ["hand", expect.any(Number), true]]);
});
