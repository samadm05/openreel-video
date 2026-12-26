/** Turn the speech model's word times into phrases that carry their words. */
export interface WhisperChunk { readonly text: string; readonly timestamp: readonly [number | null, number | null] }
export interface SpokenWord { readonly text: string; readonly start: number; readonly end: number }
/** A phrase, in seconds. `words` is missing when the model gave no word times. */
export interface WhisperPhrase { readonly text: string; readonly timestamp: [number, number]; readonly words?: SpokenWord[] }

const SENTENCE_END = /[.!?…。！？]["')\]”’»]*$/;
const PAUSE = 0.8;
const MAX_WORDS = 30;
const SHORTEST = 0.04;
/** Nobody says this many words in a second. The model lost the thread and put the words anywhere. */
const FASTEST = 9;
const RUSH = 6;

/** Whether the word times can be true. Lost ones are missing, or many words at one moment, often at or after the end of the piece. */
export function wordTimesHold(chunks: readonly WhisperChunk[], length: number): boolean {
  const starts = chunks.filter((c) => /[\p{L}\p{N}]/u.test(c.text)).map((c) => c.timestamp[0]);
  const known = starts.filter((s): s is number => s !== null && s < length - SHORTEST);
  // Even a handful of words counts: they can be all that is left of a long piece in which much more was said.
  if (known.length < starts.length * (starts.length < RUSH ? 0.5 : 0.7)) return false;
  if (starts.length < RUSH) return true;
  const rushed = new Set<number>();
  for (let i = RUSH - 1; i < known.length; i++) if (known[i] - known[i - RUSH + 1] < (RUSH - 1) / FASTEST) for (let k = i - RUSH + 1; k <= i; k++) rushed.add(k);
  return rushed.size < known.length * 0.3;
}

/**
 * Words of one piece of the recording, which starts at `offset` and lasts `length` seconds: in order, inside the piece,
 * never overlapping. `heard` narrows a word to the sound in it, in seconds of the recording.
 */
export function phrasesFromWords(chunks: readonly WhisperChunk[], offset: number, length: number, heard?: (start: number, end: number, letters: number, last: boolean) => [number, number]): WhisperPhrase[] {
  // `raw` keeps the spacing of the model: languages written without spaces have none between words.
  const words: Array<{ raw: string; start: number; end: number }> = [];
  for (const { text, timestamp } of chunks) {
    if (!text.trim()) continue;
    const last = words[words.length - 1];
    if (last && !/[\p{L}\p{N}]/u.test(text)) { last.raw += text; continue; }
    const start = Math.min(Math.max(0, length - SHORTEST), Math.max(last ? last.start + SHORTEST : 0, timestamp[0] ?? last?.end ?? 0));
    const end = Math.min(length, Math.max(start + SHORTEST, timestamp[1] ?? start + 0.3));
    if (last && last.end > start) last.end = start;
    words.push({ raw: text, start, end });
  }
  if (heard) for (const [i, word] of words.entries()) {
    const [start, end] = heard(offset + word.start, offset + word.end, word.raw.replace(/[^\p{L}\p{N}]+/gu, "").length, i === words.length - 1);
    if (end - start >= SHORTEST) { word.start = start - offset; word.end = end - offset; }
  }
  const phrases: WhisperPhrase[] = [];
  let open: typeof words = [];
  const close = () => {
    if (!open.length) return;
    phrases.push({
      text: open.map((w) => w.raw).join("").trim(),
      timestamp: [offset + open[0].start, offset + open[open.length - 1].end],
      words: open.map((w) => ({ text: w.raw.trim(), start: offset + w.start, end: offset + w.end })),
    });
    open = [];
  };
  words.forEach((word, i) => {
    open.push(word);
    const next = words[i + 1];
    if (!next || SENTENCE_END.test(word.raw.trim()) || next.start - word.end >= PAUSE || open.length >= MAX_WORDS) close();
  });
  return phrases;
}

/** So long without a word, in a piece where somebody speaks, is worth a second look. */
const UNHEARD = 4;
/** Fewer words, or words in a small part of the gap, are what the model makes of noise. */
const LEAST_WORDS = 4;
const LEAST_SHARE = 0.3;

const wordCount = (phrases: readonly WhisperPhrase[]) => phrases.reduce((sum, p) => sum + (p.words?.length ?? p.text.split(/\s+/).length), 0);

/**
 * The model sometimes skips the beginning or the middle of a piece, mostly where the voice is hardly louder than the
 * street. `hear` listens to such a gap by itself, in seconds of the recording. What clearly is speech is added.
 */
export async function addMissedSpeech(phrases: readonly WhisperPhrase[], from: number, to: number, hear: (start: number, end: number) => Promise<WhisperPhrase[]>): Promise<WhisperPhrase[]> {
  if (wordCount(phrases) < LEAST_WORDS) return [...phrases];
  const spoken = phrases.flatMap((p) => p.words?.map(({ start, end }) => [start, end] as const) ?? [p.timestamp]);
  const found: WhisperPhrase[] = [];
  let at = from;
  for (const [start, end] of [...spoken, [to, to] as const]) {
    if (start - at >= UNHEARD) {
      const again = await hear(at, start);
      const lasts = again.length ? again[again.length - 1].timestamp[1] - again[0].timestamp[0] : 0;
      if (wordCount(again) >= LEAST_WORDS && lasts >= (start - at) * LEAST_SHARE) found.push(...again);
    }
    at = Math.max(at, end);
  }
  return found.length ? [...phrases, ...found].sort((a, b) => a.timestamp[0] - b.timestamp[0]) : [...phrases];
}

/** The part of the speech model that turns attention into word times. */
export interface WordAligner { _extract_token_timestamps(outputs: unknown, heads: unknown, frames?: number | null, precision?: number): unknown }
/** The library version that is known to need `cropAttentionToSound`. Check it again after an upgrade. */
export const CROPS_TOO_LATE = "3.8.1";

/**
 * The library counts a recording in steps of 10 ms and crops the attention, which has steps of 20 ms, to that number. A
 * piece under 30 seconds is therefore aligned to twice its length, and its words end up in the empty part after it.
 */
export function cropAttentionToSound(model: WordAligner): void {
  const align = model._extract_token_timestamps.bind(model);
  model._extract_token_timestamps = (outputs, heads, frames, precision) => align(outputs, heads, frames == null ? frames : Math.ceil(frames / 2), precision);
}

/** Phrases of one piece when the model gave phrase times only. */
export const phrasesWithoutWords = (chunks: readonly WhisperChunk[], offset: number, length: number): WhisperPhrase[] => chunks.flatMap(({ text, timestamp }) => {
  if (!text.trim()) return [];
  const start = Math.min(length, Math.max(0, timestamp[0] ?? 0));
  const end = Math.min(length, Math.max(start, timestamp[1] ?? start + 3));
  return end > start ? [{ text: text.trim(), timestamp: [offset + start, offset + end] as [number, number] }] : [];
});
