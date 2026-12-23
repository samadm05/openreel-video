import type { Transcript } from "../captions/transcript";
import type { MediaAnalysis, ShotAnalysis } from "./types";

/**
 * Search the project's footage by what is said, what was noted about the picture, the file name and measured picture
 * properties. It is lexical (BM25 with light stemming), so it needs no model and no network; descriptions written by a
 * vision model become searchable because they are stored as notes. Results point at source ranges that can go straight
 * onto the timeline.
 */
export interface FootageEntry {
  readonly mediaId: string;
  readonly mediaName: string;
  readonly mediaType: "video" | "audio" | "image";
  readonly duration: number;
  readonly analysis?: MediaAnalysis | null;
  readonly transcript?: Transcript | null;
}

export type FootageMatchKind = "speech" | "note" | "shot" | "name";

export interface FootageHit {
  readonly mediaId: string;
  readonly mediaName: string;
  readonly start: number;
  readonly end: number;
  readonly score: number;
  readonly kind: FootageMatchKind;
  /** What matched: the spoken sentence, the note or the measured properties. */
  readonly text: string;
}

interface Doc { entry: FootageEntry; kind: FootageMatchKind; start: number; end: number; text: string; terms: string[] }

const STOP = new Set("a an and are as at be by clip clips find footage for from get has have i in into is it its me moment moments my of on or part parts scene scenes section sections shot shots show some that the their them there these they this to video videos was we were what when where which with you your".split(" "));

/** Conservative English suffix stripping; other scripts and languages pass through unchanged. */
export function stem(word: string): string {
  if (word.length <= 3 || !/^[a-z]+$/.test(word)) return word;
  for (const [suffix, replacement] of [["sses", "ss"], ["ies", "y"], ["ing", ""], ["edly", ""], ["ed", ""], ["es", "e"], ["s", ""], ["ly", ""]] as const) {
    if (!word.endsWith(suffix) || (suffix === "s" && word.endsWith("ss"))) continue;
    const base = word.slice(0, -suffix.length) + replacement;
    if (base.length < 3 || !/[aeiouy]/.test(base)) continue;
    return base.replace(/([bdfgmnprt])\1$/, "$1").replace(/e$/, "");
  }
  return word.replace(/e$/, "");
}

export function footageTerms(text: string, keepStopWords = false): string[] {
  const tokens = text.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) ?? [];
  return tokens.filter((token) => keepStopWords || !STOP.has(token)).map(stem);
}

/** Words that describe a measured property rather than content. */
const SHOT_WORDS: Record<string, (shot: ShotAnalysis, talking: number) => boolean> = {
  dark: (s) => s.issues.includes("dark"), black: (s) => s.issues.includes("black"),
  bright: (s) => s.luma > 0.6, overexposed: (s) => s.issues.includes("overexposed"),
  blurry: (s) => s.issues.includes("soft"), soft: (s) => s.issues.includes("soft"),
  sharp: (s) => s.quality > 0.7 && !s.issues.includes("soft"), colorful: (s) => s.saturation > 0.45,
  still: (s) => s.motionLevel === "still", static: (s) => s.motionLevel === "still",
  action: (s) => s.motionLevel === "active", moving: (s) => s.motionLevel === "active", fast: (s) => s.motionLevel === "active",
  talking: (_, t) => t > 0.4, speaking: (_, t) => t > 0.4, speech: (_, t) => t > 0.4, interview: (_, t) => t > 0.4,
  silent: (_, t) => t < 0.08, quiet: (_, t) => t < 0.08,
};
const SHOT_TERMS = new Map(Object.entries(SHOT_WORDS).map(([word, test]) => [stem(word), { word, test }]));

/** Share of a range covered by foreground sound. */
export function activityShare(analysis: MediaAnalysis | null | undefined, start: number, end: number): number {
  if (!analysis?.audio || end <= start) return 0;
  const covered = analysis.audio.activity.reduce((sum, r) => sum + Math.max(0, Math.min(end, r.end) - Math.max(start, r.start)), 0);
  return Math.min(1, covered / (end - start));
}

function documents(entries: readonly FootageEntry[]): Doc[] {
  const docs: Doc[] = [];
  for (const entry of entries) {
    const add = (kind: FootageMatchKind, start: number, end: number, text: string, extra = "") => {
      const terms = footageTerms(`${text} ${extra}`);
      if (terms.length) docs.push({ entry, kind, start, end, text, terms });
    };
    add("name", 0, entry.duration, entry.mediaName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "));
    for (const sentence of entry.transcript?.sentences ?? [])
      add("speech", sentence.start, sentence.end, entry.transcript!.words.slice(sentence.wordStart, sentence.wordEnd).map((w) => w.text).join(" "), sentence.speaker ?? "");
    for (const note of entry.analysis?.notes ?? []) add("note", note.start, note.end, note.text, note.tags.join(" "));
  }
  return docs;
}

const KIND_WEIGHT: Record<FootageMatchKind, number> = { note: 1.2, speech: 1, name: 0.55, shot: 0.5 };

export interface FootageSearchOptions { readonly limit?: number; readonly mediaIds?: readonly string[]; readonly minQuality?: number }

export function searchFootage(entries: readonly FootageEntry[], query: string, options: FootageSearchOptions = {}): FootageHit[] {
  const scoped = options.mediaIds ? entries.filter((e) => options.mediaIds!.includes(e.mediaId)) : entries;
  const terms = [...new Set(footageTerms(query))];
  if (!terms.length) return [];
  const docs = documents(scoped);
  const hits: FootageHit[] = [];
  const average = docs.reduce((sum, d) => sum + d.terms.length, 0) / Math.max(1, docs.length);
  const frequency = new Map(terms.map((term) => [term, docs.filter((d) => d.terms.includes(term)).length]));
  const phrase = footageTerms(query, true).join(" ");
  for (const doc of docs) {
    let score = 0;
    let matched = 0;
    for (const term of terms) {
      const count = doc.terms.filter((t) => t === term).length;
      if (!count) continue;
      matched++;
      const df = frequency.get(term)!;
      const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
      score += idf * (count * 2.2) / (count + 1.2 * (0.25 + 0.75 * doc.terms.length / average));
    }
    if (!matched) continue;
    // Prefer results that cover the whole question over ones that repeat one of its words.
    score *= (matched / terms.length) ** 1.5 * KIND_WEIGHT[doc.kind];
    if (terms.length > 1 && footageTerms(doc.text, true).join(" ").includes(phrase)) score *= 1.6;
    hits.push({ mediaId: doc.entry.mediaId, mediaName: doc.entry.mediaName, start: doc.start, end: doc.end, score, kind: doc.kind, text: doc.text });
  }
  const measured = terms.flatMap((term) => { const found = SHOT_TERMS.get(term); return found ? [found] : []; });
  if (measured.length) for (const entry of scoped) for (const shot of entry.analysis?.shots ?? []) {
    const talking = activityShare(entry.analysis, shot.start, shot.end);
    const matching = measured.filter((m) => m.test(shot, talking));
    if (!matching.length) continue;
    hits.push({
      mediaId: entry.mediaId, mediaName: entry.mediaName, start: shot.start, end: shot.end, kind: "shot",
      score: KIND_WEIGHT.shot * (matching.length / terms.length) ** 1.5 * (0.5 + 0.5 * shot.quality),
      text: `Measured: ${matching.map((m) => m.word).join(", ")}`,
    });
  }
  const best = hits.filter((hit) => {
    if (!options.minQuality) return true;
    const shots = scoped.find((e) => e.mediaId === hit.mediaId)?.analysis?.shots ?? [];
    const under = shots.filter((s) => s.start < hit.end && s.end > hit.start);
    return !under.length || Math.max(...under.map((s) => s.quality)) >= options.minQuality;
  }).sort((a, b) => b.score - a.score || a.start - b.start);
  // One result per moment: drop a weaker hit that mostly repeats a stronger one.
  const kept: FootageHit[] = [];
  for (const hit of best) {
    const repeats = kept.some((other) => {
      if (other.mediaId !== hit.mediaId) return false;
      const shared = Math.min(hit.end, other.end) - Math.max(hit.start, other.start);
      return shared > 0.6 * Math.max(0.01, Math.min(hit.end - hit.start, other.end - other.start));
    });
    if (!repeats) kept.push(hit);
    if (kept.length >= (options.limit ?? 20)) break;
  }
  return kept;
}
