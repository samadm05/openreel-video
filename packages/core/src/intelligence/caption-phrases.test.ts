import { describe, expect, it } from "vitest";
import { buildCaptions } from "./caption-build";
import { speak } from "./test-fixtures";

const phrases = (sentences: readonly string[], terms: readonly string[] = [], maxWords = 8) =>
  buildCaptions(speak(sentences).transcript.words.map((w) => ({ text: w.text, start: w.start, end: w.end })), { idPrefix: "c", maxWords, maxChars: 46, phrases: { terms: new Set(terms) } });
const marked = (cues: ReturnType<typeof phrases>) => cues.map((c) => c.words!.map((w) => (w.emphasis ? `[${w.text}]` : w.text)).join(" "));

describe("phrase captions", () => {
  it("keeps a name in one piece, brings it out, and leaves out commas and full stops", () => {
    expect(marked(phrases(["Hey there, my name is Robin from Clearview Glass and Gutters.", "Are you ready for the summer?"]))).toEqual([
      "Hey There", "My Name is [Robin]", "From [Clearview] [Glass] [and] [Gutters]", "Are You Ready for the Summer?",
    ]);
  });
  it("breaks where a reader would and fills phrases evenly", () => {
    const cues = phrases(["they had a storm about a year ago so they shut down for a while and lost all of their screens"]);
    for (const cue of cues) {
      expect(cue.words!.length).toBeGreaterThan(1);
      expect(cue.words!.length).toBeLessThanOrEqual(8);
      expect(cue.text).not.toMatch(/ (?:a|the|of|their|and)$/i);
      expect(cue.text).not.toMatch(/^(?:ago|down)/i);
    }
    expect(cues.map((c) => c.text).join(" ").toLowerCase()).toBe("they had a storm about a year ago so they shut down for a while and lost all of their screens");
  });
  it("brings out a wanted word the first time it is said, and numbers always", () => {
    expect(marked(phrases(["We wash every window by hand.", "Then we wash the window again.", "It takes 45 minutes."], ["window"]))).toEqual([
      "We Wash Every [Window] by Hand", "Then We Wash the Window Again", "It Takes [45] Minutes",
    ]);
  });
  it("takes nothing for a name when everything has a capital, and leaves other languages and spellings as they are", () => {
    expect(marked(phrases(["We Clean Every Window By Hand."]))).toEqual(["We Clean Every Window By Hand"]);
    expect(phrases(["limpiamos todas las ventanas a mano."])[0].text).toBe("limpiamos todas las ventanas a mano");
    expect(phrases(["you can find it on iPhone and on your computer."]).map((c) => c.text).join(" ")).toContain("iPhone");
  });
  it("holds a phrase until the next one in a short pause, not in a long one", () => {
    const words = [["one", 0, 0.4], ["two.", 0.4, 0.8], ["three", 1.1, 1.5], ["four.", 1.5, 1.9], ["five", 4, 4.4], ["six", 4.4, 4.8]].map(([text, start, end]) => ({ text: text as string, start: start as number, end: end as number }));
    expect(buildCaptions(words, { idPrefix: "c", phrases: {} }).map((c) => c.endTime)).toEqual([1.1, 1.9, 4.8]);
    expect(buildCaptions(words, { idPrefix: "c" }).map((c) => c.endTime)).toEqual([0.8, 1.9, 4.8]);
  });

  it("never brings out a common word, even when the description uses it", () => {
    const marked = phrases(["We are helping a shop get ready.", "Give us a call."], ["us", "get", "help", "call"]).flatMap((cue) => (cue.words ?? []).filter((w) => w.emphasis).map((w) => w.text));
    expect(marked).toEqual(["Helping", "Call"]);
  });
});
