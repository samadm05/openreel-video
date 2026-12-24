/** Turn the speech model's word times into phrases that carry their words. */
export interface WhisperChunk { readonly text: string; readonly timestamp: readonly [number | null, number | null] }
export interface SpokenWord { readonly text: string; readonly start: number; readonly end: number }
/** A phrase, in seconds. `words` is missing when the model gave no word times. */
export interface WhisperPhrase { readonly text: string; readonly timestamp: [number, number]; readonly words?: SpokenWord[] }

const SENTENCE_END = /[.!?…。！？]["')\]”’»]*$/;
const PAUSE = 0.8;
const MAX_WORDS = 30;
const SHORTEST = 0.04;

/**
 * Words of one piece of the recording, which starts at `offset` and lasts `length` seconds: in order, inside the piece,
 * never overlapping. `heard` narrows a word to the sound in it, in seconds of the recording.
 */
export function phrasesFromWords(chunks: readonly WhisperChunk[], offset: number, length: number, heard?: (start: number, end: number) => [number, number]): WhisperPhrase[] {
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
  if (heard) for (const word of words) {
    const [start, end] = heard(offset + word.start, offset + word.end);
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

/** Phrases of one piece when the model gave phrase times only. */
export const phrasesWithoutWords = (chunks: readonly WhisperChunk[], offset: number, length: number): WhisperPhrase[] => chunks.flatMap(({ text, timestamp }) => {
  if (!text.trim()) return [];
  const start = Math.min(length, Math.max(0, timestamp[0] ?? 0));
  const end = Math.min(length, Math.max(start, timestamp[1] ?? start + 3));
  return end > start ? [{ text: text.trim(), timestamp: [offset + start, offset + end] as [number, number] }] : [];
});
