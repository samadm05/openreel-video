import { footageTerms } from "./footage-search";

/**
 * Where to lay pictures over someone talking. A picture goes over the words that mention it when the file name, a note
 * or a description says what it shows; the other pictures break up the long stretches in between.
 */
export interface CutawayCandidate {
  readonly duration: number;
  /** What the picture shows, as `footageTerms`. Empty when nothing is known about it. */
  readonly terms: ReadonlySet<string>;
  /** The file it comes from. */
  readonly source: string;
  /** Position in a before/after story: lower is shown first. Equal ranks may come in any order. */
  readonly rank: number;
}

export interface SpokenWord { readonly text: string; readonly start: number }

export interface CutawaySlots {
  /** Cutaways stay inside this part of the cut. */
  readonly from: number;
  readonly to: number;
  /** Seconds of the speaker between two pictures that nobody mentions. */
  readonly gap: number;
  /** Where the speaker's picture jumps because something was cut out. A picture is laid over a jump when one is near. */
  readonly jumps?: readonly number[];
}

export interface PlacedCutaway { readonly index: number; readonly start: number; readonly duration: number; /** The words it illustrates. */ readonly said: readonly string[] }

/** Appear just before the word, the way an editor would cut. */
const LEAD = 0.15;
/** A word has to single out both a picture and a moment. "Window" in an ad about windows does neither. */
const DISTINCT = 0.25;
/** Words that say nothing about what a picture shows, or that people use all the time without pointing at anything. */
export const VAGUE = new Set(footageTerms("broll roll cutaway img dsc mov pic image photo picture footage take final edit copy before after during result good great nice best use make look show see person people man woman thing time work day new very well just all can will not out over then than here right back one two three"));

const byTime = (a: PlacedCutaway, b: PlacedCutaway) => a.start - b.start;

const isStory = (candidates: readonly CutawayCandidate[]) => new Set(candidates.map((c) => c.rank)).size > 1;
/** A story never shows the result before the problem. */
const storyKept = (candidates: readonly CutawayCandidate[]): InOrder => (placed, rank, start) =>
  !isStory(candidates) || placed.every((p) => (p.start < start ? candidates[p.index].rank <= rank : candidates[p.index].rank >= rank));

export function placeCutaways(candidates: readonly CutawayCandidate[], words: readonly SpokenWord[], slots: CutawaySlots): PlacedCutaway[] {
  const story = isStory(candidates), inOrder = storyKept(candidates);
  const mentioned = placeMentioned(candidates, words, slots, inOrder);
  const placed = fill(candidates, mentioned, slots, inOrder);
  if (!story || !mentioned.length) return placed;
  // Following the words must not cost the story one of its halves.
  const plain = fill(candidates, [], slots, inOrder);
  const ranks = (cut: readonly PlacedCutaway[]) => new Set(cut.map((p) => candidates[p.index].rank)).size;
  return ranks(placed) < ranks(plain) ? plain : placed;
}

/** Only the pictures that somebody mentions, for a cut that shows pictures all the way through. They may touch. */
export function mentionedCutaways(candidates: readonly CutawayCandidate[], words: readonly SpokenWord[], from: number, to: number): PlacedCutaway[] {
  return placeMentioned(candidates, words, { from, to, gap: 0 }, storyKept(candidates));
}

type InOrder = (placed: readonly PlacedCutaway[], rank: number, start: number) => boolean;

function placeMentioned(candidates: readonly CutawayCandidate[], words: readonly SpokenWord[], { from, to, gap }: CutawaySlots, inOrder: InOrder): PlacedCutaway[] {
  const spoken = words.flatMap((word) => footageTerms(word.text).map((term) => ({ term, start: word.start, text: word.text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "") })))
    .filter(({ term }) => term.length > 2 && !/^\d+$/.test(term) && !VAGUE.has(term));
  const times = new Map<string, number>();
  for (const { term } of spoken) times.set(term, (times.get(term) ?? 0) + 1);
  const sources = (term: string) => new Set(candidates.filter((c) => c.terms.has(term)).map((c) => c.source)).size;
  const weight = new Map([...times].map(([term, count]) => { const files = sources(term); return [term, files ? 1 / (files * count) : 0]; }));

  const options = candidates.flatMap((candidate, index) => spoken.filter(({ term }) => candidate.terms.has(term)).flatMap(({ start: said }) => {
    const start = Math.min(Math.max(from, said - LEAD), to - candidate.duration);
    // Too early or too late in the cut to be on screen while the word is spoken.
    if (start < from || start > said + 0.4 || start + candidate.duration < said + 0.3) return [];
    const heard = new Map(spoken.filter((w) => candidate.terms.has(w.term) && w.start >= said && w.start < start + candidate.duration).map((w) => [w.term, w.text]));
    const strength = [...heard.keys()].reduce((sum, term) => sum + weight.get(term)!, 0);
    return strength >= DISTINCT ? [{ index, start, duration: candidate.duration, said: [...heard.values()], strength }] : [];
  })).sort((a, b) => b.strength - a.strength || a.start - b.start || a.index - b.index);

  const placed: PlacedCutaway[] = [];
  for (const { index, start, duration, said } of options) {
    const room = placed.every((p) => p.index !== index && (start >= p.start + p.duration + gap / 2 || start + duration + gap / 2 <= p.start));
    if (room && inOrder(placed, candidates[index].rank, start)) placed.push({ index, start, duration, said });
  }
  return placed.sort(byTime);
}

function fill(candidates: readonly CutawayCandidate[], mentioned: readonly PlacedCutaway[], { from, to, gap, jumps = [] }: CutawaySlots, inOrder: InOrder): PlacedCutaway[] {
  /** Waits a little when that puts the picture over the next jump. */
  const overJump = (at: number, duration: number): number => {
    const jump = jumps.find((time) => time >= at + 0.2);
    const start = jump === undefined ? at : Math.max(at, jump - duration / 2);
    return start <= at + gap / 2 && start + duration <= to ? start : at;
  };
  /** The first free place at or after `at`, or null when the cut is over. */
  const free = (at: number, duration: number): number | null => {
    at = overJump(at, duration);
    for (const p of mentioned) if (at < p.start + p.duration + gap && at + duration + gap / 2 > p.start) at = p.start + p.duration + gap;
    return at + duration > to + 1e-9 ? null : at;
  };
  const rest = candidates.map((_, index) => index).filter((index) => !mentioned.some((p) => p.index === index));
  const chosen: number[] = [];
  let at = from;
  for (const index of rest) {
    const start = free(at, candidates[index].duration);
    if (start === null) break;
    chosen.push(index);
    at = start + candidates[index].duration + gap;
  }
  chosen.sort((a, b) => candidates[a].rank - candidates[b].rank || a - b);
  const placed = [...mentioned];
  at = from;
  for (const index of chosen) {
    const { duration, rank } = candidates[index];
    const start = free(at, duration);
    if (start === null) break;
    if (!inOrder(placed, rank, start)) continue;
    placed.push({ index, start, duration, said: [] });
    at = start + duration + gap;
  }
  return placed.sort(byTime);
}
