import type { Clip, CaptionAnimationStyle, CueSettings, Subtitle, SubtitleStyle } from "../types/timeline";
import { findFillerWords, type TranscriptWord } from "../captions/transcript";
import { CLAUSE_END, groupPhrases, phraseWords, SENTENCE_END, type CaptionWord, type TimedWord } from "./caption-phrases";

export type { CaptionWord, TimedWord } from "./caption-phrases";

/** Whether source time maps to sequence time by a constant, forward speed. */
export const hasLinearForwardTime = (clip: Pick<Clip, "reversed" | "speed" | "speedKeyframes" | "freezeFrames">): boolean =>
  !clip.reversed && (clip.speed ?? 1) > 0 && !clip.speedKeyframes?.length && !clip.freezeFrames?.length;

/**
 * Words of a source transcript as they are heard in one timeline clip. A word counts when its middle is inside the
 * clip's source range, so a word cut in half at an edit appears once at most.
 */
export function wordsInClip(clip: Clip, words: readonly TranscriptWord[]): TimedWord[] {
  if (!hasLinearForwardTime(clip)) return [];
  const speed = clip.speed ?? 1;
  const end = clip.startTime + clip.duration;
  const out: TimedWord[] = [];
  for (const word of words) {
    const middle = (word.start + word.end) / 2;
    if (middle < clip.inPoint || middle >= clip.outPoint) continue;
    const start = Math.max(clip.startTime, clip.startTime + (word.start - clip.inPoint) / speed);
    const stop = Math.min(end, clip.startTime + (word.end - clip.inPoint) / speed);
    if (stop - start < 0.01) continue;
    out.push({ text: word.text, start, end: stop, ...(word.speaker ? { speaker: word.speaker } : {}) });
  }
  return out;
}

export interface CaptionBuildOptions {
  readonly maxWords?: number;
  readonly maxChars?: number;
  /** A pause longer than this starts a new caption. Default 0.6 s. */
  readonly maxGap?: number;
  /** Shortest time a caption stays up, when the next one leaves room. Default 0.6 s. */
  readonly minDuration?: number;
  readonly style?: SubtitleStyle;
  readonly animationStyle?: CaptionAnimationStyle;
  readonly language?: string;
  readonly removeFillers?: boolean;
  readonly idPrefix: string;
  /** Where the captions stand, when the style's position is not enough. */
  readonly cueSettings?: CueSettings;
  /**
   * Whole phrases that are easy to read at a glance: evenly filled, never broken inside a name, without commas and full
   * stops, in Title Case when it is English, with names and numbers as key words. `terms` are other words to bring
   * out, as `footageTerms`; each stands out the first time it is said.
   */
  readonly phrases?: { readonly terms?: ReadonlySet<string> };
}

const SAFE_FILLERS = ["um", "umm", "uh", "uhh", "uhm", "er", "erm", "hmm"];

/** Group timed words into short captions that follow the phrasing: sentence ends, pauses, then length limits. */
export function buildCaptions(input: readonly TimedWord[], options: CaptionBuildOptions): Subtitle[] {
  const maxWords = Math.max(1, Math.round(options.maxWords ?? 6));
  const maxChars = Math.max(8, Math.round(options.maxChars ?? 36));
  const maxGap = options.maxGap ?? 0.6;
  const minDuration = options.minDuration ?? 0.6;
  let words = input.filter((word) => word.text.trim() && word.end > word.start).sort((a, b) => a.start - b.start);
  if (options.removeFillers) {
    const indexed = words.map((word, index): TranscriptWord => ({ id: String(index), subtitleId: "", index, text: word.text, start: word.start, end: word.end, estimated: false }));
    const drop = new Set(findFillerWords(indexed, SAFE_FILLERS).flatMap((f) => indexed.slice(f.wordStart, f.wordEnd + 1).map((w) => w.index)));
    words = words.filter((_, index) => !drop.has(index));
  }
  const groups: CaptionWord[][] = [];
  let group: TimedWord[] = [];
  const flush = () => { if (group.length) groups.push(group); group = []; };
  if (options.phrases) groups.push(...phraseWords(groupPhrases(words, { maxWords, maxChars, maxGap }), options.phrases.terms));
  else for (const word of words) {
    const last = group[group.length - 1];
    if (last) {
      const chars = group.reduce((sum, w) => sum + w.text.length + 1, 0) + word.text.length;
      const clauseBreak = CLAUSE_END.test(last.text) && group.length >= Math.ceil(maxWords / 2);
      if (group.length >= maxWords || chars > maxChars || word.start - last.end > maxGap || SENTENCE_END.test(last.text) || clauseBreak || word.speaker !== last.speaker) flush();
    }
    group.push(word);
  }
  flush();
  return groups.map((items, index) => {
    const startTime = items[0].start;
    const spokenEnd = items[items.length - 1].end;
    const nextStart = groups[index + 1]?.[0].start ?? Infinity;
    // Still phrases stay up until the next one, so that they do not flicker in short pauses.
    const held = options.phrases && nextStart - spokenEnd < maxGap ? nextStart : spokenEnd;
    const endTime = Math.max(held, Math.min(nextStart, startTime + minDuration));
    return {
      id: `${options.idPrefix}-${index}`,
      text: items.map((w) => w.text).join(" "),
      startTime,
      endTime,
      words: items.map((w) => ({ text: w.text, startTime: w.start, endTime: w.end, ...(w.emphasis ? { emphasis: true } : {}) })),
      ...(options.style ? { style: options.style } : {}),
      ...(options.cueSettings ? { cueSettings: options.cueSettings } : {}),
      ...(options.animationStyle && options.animationStyle !== "none" ? { animationStyle: options.animationStyle } : {}),
      ...(options.language ? { language: options.language } : {}),
      ...(items[0].speaker ? { speaker: items[0].speaker } : {}),
    };
  });
}
