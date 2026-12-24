import { findFillerWords, type Transcript, type TranscriptWord } from "../captions/transcript";
import { footageTerms } from "./footage-search";
import { clamp01 } from "./types";

/** A sentence of a source transcript with the numbers the planners rank it by. All scores are 0..1 heuristics. */
export interface SpeechSegment {
  readonly mediaId: string;
  readonly index: number;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly words: readonly TranscriptWord[];
  /** Spoken parts of the sentence; pauses longer than the limit and hesitations are left out. */
  readonly ranges: readonly { start: number; end: number }[];
  readonly spoken: number;
  readonly relevance: number;
  readonly hook: number;
  readonly value: number;
  /** Said again nearly word for word later, or a remark about the recording itself ("let me say that again"). */
  readonly retake: boolean;
  readonly reasons: readonly string[];
}

const QUESTION = /\?["')\]”’]*$|^(?:who|what|why|how|when|where|which|did|do|does|is|are|can|could|would|have|has|ever)\b/i;
const NUMBER = /\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|percent|half|twice|first|only|never|always|free|save|biggest|best|worst|secret|mistake|stop|new|now|today)\b/i;
const ADDRESS = /\b(?:you|your|you're|you'll|yourself)\b/i;
/** Openers that lean on an earlier sentence, so the line does not stand alone. */
const DEPENDENT = /^(?:and|but|so|because|also|then|or|which|that's|it's|it|this|these|those|they|he|she|anyway|plus|well)\b/i;
/** Talk to the camera operator, not to the viewer. The whole sentence has to be such a remark. English only. */
const RECORDING_REMARK = /^(?:(?:um|uh|so|and|sorry|ok|okay|wait|no|oops|actually|alright|right|hang on|hold on|cut)[\s,.!]+)*(?:(?:sorry|cut|oops|hang on|hold on|wait)|(?:please )?(?:let me|let's|lets|can i|can we|could we|i'll|i will|i'm going to|we'll|i need to|i want to)\s+(?:just\s+)?(?:say|try|do|start|take|go|run)\s+(?:(?:that|this|it|one|the line)\s+)?(?:again|over|from the top|one more time|once more|another take)(?: from the top)?|(?:from the top|one more time|once more|start(?:ing)? over|(?:and )?take (?:one|two|three|four|five|\d+))|(?:are we|is it|is this|is that)\s+(?:rolling|recording|on))[\s.!?…]*$/i;
const HESITATIONS = ["um", "umm", "uh", "uhh", "uhm", "er", "erm", "hmm"];

const similarity = (a: readonly string[], b: readonly string[]): number => {
  const left = new Set(a), right = new Set(b);
  if (left.size < 3 || right.size < 3) return 0;
  let shared = 0;
  for (const term of left) if (right.has(term)) shared++;
  return shared / Math.min(left.size, right.size);
};

export interface SpeechScoringOptions {
  readonly goal?: string;
  /** Pauses inside a sentence longer than this are cut out. Default 0.45 s. */
  readonly maxPause?: number;
}

/** A line said twice in a row without a stop between: the first go is the retake. */
function repeatedWords(words: readonly TranscriptWord[]): TranscriptWord[] {
  const said = words.map((w) => w.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""));
  const first: TranscriptWord[] = [];
  for (let i = 0; i < words.length; i++) {
    for (let n = Math.min(20, Math.floor((words.length - i) / 2)); n >= 4; n--) {
      if (!said.slice(i, i + n).every((word, k) => word === said[i + n + k])) continue;
      first.push(...words.slice(i, i + n));
      i += n - 1;
      break;
    }
  }
  return first;
}

function spokenRanges(words: readonly TranscriptWord[], maxPause: number): { start: number; end: number }[] {
  const drop = new Set([...findFillerWords(words, HESITATIONS).flatMap((f) => words.slice(f.wordStart, f.wordEnd + 1)), ...repeatedWords(words)].map((w) => w.id));
  const ranges: { start: number; end: number }[] = [];
  let broken = true;
  for (const word of words) {
    if (drop.has(word.id)) { broken = true; continue; }
    const last = ranges[ranges.length - 1];
    if (last && !broken && word.start - last.end <= maxPause) last.end = Math.max(last.end, word.end);
    else ranges.push({ start: word.start, end: word.end });
    broken = false;
  }
  return ranges;
}

/** Score every sentence of one transcript for a goal. */
export function scoreSpeech(mediaId: string, transcript: Transcript, options: SpeechScoringOptions = {}): SpeechSegment[] {
  const maxPause = options.maxPause ?? 0.45;
  const goal = new Set(footageTerms(options.goal ?? ""));
  const drafts = transcript.sentences.map((sentence) => {
    const words = transcript.words.slice(sentence.wordStart, sentence.wordEnd);
    const text = words.map((w) => w.text).join(" ");
    return { sentence, words, text, terms: footageTerms(text) };
  });
  return drafts.map(({ sentence, words, text, terms }, index) => {
    const ranges = spokenRanges(words, maxPause);
    const spoken = ranges.reduce((sum, r) => sum + r.end - r.start, 0);
    const matched = [...new Set(terms)].filter((term) => goal.has(term));
    const relevance = goal.size ? clamp01(matched.length / Math.min(4, goal.size)) : 0;
    const question = QUESTION.test(text), number = NUMBER.test(text), address = ADDRESS.test(text), dependent = DEPENDENT.test(text);
    const short = spoken >= 1 && spoken <= 6;
    const hook = clamp01(0.3 * +question + 0.25 * +number + 0.25 * +address + 0.2 * +short + 0.25 * relevance - 0.3 * +dependent);
    const pace = spoken > 0 ? words.length / spoken : 0;
    const complete = /[.!?…]["')\]”’]*$/.test(text);
    const retake = RECORDING_REMARK.test(text.trim().replace(/[’‘]/g, "'")) || drafts.slice(index + 1, index + 5).some((later) => similarity(terms, later.terms) >= 0.8);
    const value = clamp01(
      0.3 + 0.35 * relevance + 0.2 * hook + 0.1 * clamp01((pace - 1) / 2) + 0.1 * +complete -
      (words.length < 3 ? 0.3 : 0) - (retake ? 0.5 : 0));
    const reasons = [
      ...(matched.length ? ["matches your goal"] : []), ...(question ? ["asks a question"] : []),
      ...(address ? ["speaks to the viewer"] : []), ...(number ? ["makes a concrete claim"] : []),
    ];
    return { mediaId, index, start: sentence.start, end: sentence.end, text, words, ranges, spoken, relevance, hook, value, retake, reasons };
  });
}

export interface HighlightOptions extends SpeechScoringOptions {
  readonly count: number;
  readonly minDuration: number;
  readonly maxDuration: number;
}

export interface SpeechHighlight {
  readonly mediaId: string;
  readonly start: number;
  readonly end: number;
  /** Playing time once pauses and hesitations are removed. */
  readonly spoken: number;
  readonly segments: readonly SpeechSegment[];
  readonly title: string;
  readonly score: number;
  readonly reasons: readonly string[];
}

const titleFrom = (text: string): string => {
  const words = text.replace(/^["'“‘(]+/, "").split(/\s+/);
  const short = words.slice(0, 9).join(" ").replace(/[,;:.–—-]+$/, "");
  return (short.charAt(0).toUpperCase() + short.slice(1)) + (words.length > 9 ? "…" : "");
};

/**
 * Find self-contained passages in long recordings: runs of whole sentences that open on a strong line, do not lean
 * on what came before, and end at the end of a thought. Every result says why it was picked. The score ranks passages
 * of these recordings against each other; it is not a prediction of views.
 */
export function planHighlights(sources: readonly { mediaId: string; transcript: Transcript }[], options: HighlightOptions): SpeechHighlight[] {
  const min = Math.max(1, options.minDuration);
  const max = Math.max(min, options.maxDuration);
  const candidates: SpeechHighlight[] = [];
  for (const source of sources) {
    const segments = scoreSpeech(source.mediaId, source.transcript, options).filter((s) => !s.retake && s.spoken > 0);
    for (let from = 0; from < segments.length; from++) {
      const opener = segments[from];
      if (DEPENDENT.test(opener.text)) continue;
      let spoken = 0;
      for (let to = from; to < segments.length; to++) {
        // A long gap in the recording is a change of subject, not a pause to be tightened.
        if (to > from && segments[to].start - segments[to - 1].end > 4) break;
        spoken += segments[to].spoken;
        if (spoken > max) break;
        if (spoken < min) continue;
        const picked = segments.slice(from, to + 1);
        const average = picked.reduce((sum, s) => sum + s.value, 0) / picked.length;
        const ends = /[.!?…]["')\]”’]*$/.test(picked[picked.length - 1].text);
        const next = segments[to + 1];
        const cliff = next && next.start - picked[picked.length - 1].end < 1.2 && DEPENDENT.test(next.text);
        const score = clamp01(0.45 * opener.hook + 0.45 * average + 0.1 * +ends - (cliff ? 0.08 : 0));
        const reasons = [...new Set([
          ...opener.reasons.map((r) => `opening line ${r}`),
          ...(picked.some((s) => s.relevance > 0) && !opener.relevance ? ["covers your topic"] : []),
          ...(ends ? ["ends on a finished sentence"] : []),
        ])];
        candidates.push({ mediaId: source.mediaId, start: opener.start, end: picked[picked.length - 1].end, spoken, segments: picked, title: titleFrom(opener.text), score, reasons });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.start - b.start || b.spoken - a.spoken);
  const kept: SpeechHighlight[] = [];
  for (const candidate of candidates) {
    if (kept.length >= options.count) break;
    if (kept.some((k) => k.mediaId === candidate.mediaId && candidate.start < k.end - 0.01 && candidate.end > k.start + 0.01)) continue;
    kept.push(candidate);
  }
  return kept;
}
