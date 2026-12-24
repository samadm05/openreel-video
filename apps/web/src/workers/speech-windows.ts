/**
 * Cut a recording into pieces the speech model takes in one go. The model hears at most 30 seconds. Its library can
 * stitch overlapping pieces together, but that repeats some sentences and loses others, so the recording is cut where
 * it is quiet and every piece is transcribed once.
 */
export interface SpeechWindow { /** Samples, end exclusive. */ readonly start: number; readonly end: number }

const MAX_SECONDS = 28;
const MIN_SECONDS = 12;
const FRAME_SECONDS = 0.02;
/** A silence this long ends a piece: the model invents words when it is given a long silence. */
const LONG_SILENCE = 2;
/** Kept around the sound, so that soft first and last consonants survive. */
const MARGIN = 0.3;
/** About -60 dBFS: below this nobody is speaking. */
const SILENT = 0.001;

interface SoundLevels { readonly level: Float32Array; readonly size: number; readonly threshold: number; readonly loud: number }

/** Loudness of every 20 ms, and the level above which there is something to hear. */
function soundLevels(samples: Float32Array, sampleRate: number): SoundLevels {
  const size = Math.max(1, Math.round(sampleRate * FRAME_SECONDS)), count = Math.ceil(samples.length / size);
  const level = new Float32Array(count);
  for (let f = 0; f < count; f++) {
    let sum = 0;
    const from = f * size, to = Math.min(samples.length, from + size);
    for (let i = from; i < to; i++) sum += samples[i] * samples[i];
    level[f] = Math.sqrt(sum / Math.max(1, to - from));
  }
  const sorted = Float32Array.from(level).sort();
  const loud = sorted[Math.floor(count * 0.95)] ?? 0;
  // Room noise sits far under the voice; the threshold follows both.
  return { level, size, loud, threshold: Math.max(SILENT, Math.min(loud * 0.05, (sorted[Math.floor(count * 0.1)] ?? 0) * 3)) };
}

/** Silence this long inside one word means that the model gave a pause to the word. */
const PAUSE_IN_WORD = 0.2;

/**
 * Narrows a word to where it is heard. The model tends to give a pause to the word before or after it, which would put
 * a caption up, or a cut, long before anything is said. Times are in seconds.
 */
export function soundTrimmer(samples: Float32Array, sampleRate: number): (start: number, end: number, letters?: number, last?: boolean) => [number, number] {
  const { level, size, threshold } = soundLevels(samples, sampleRate), frame = size / sampleRate;
  const power = (from: number, to: number) => {
    const part = level.slice(Math.max(0, Math.floor(from / frame)), Math.max(1, Math.ceil(to / frame)));
    return part.reduce((sum, v) => sum + v * v, 0) / Math.max(1, part.length);
  };
  /** Next to a street the pause is as loud as the voice, so a word that lasts impossibly long is cut to the time it can take. */
  const fit = (start: number, end: number, letters: number | undefined, last: boolean | undefined): [number, number] => {
    if (!letters || end - start <= 0.5 + 0.1 * letters) return [start, end];
    const spoken = 0.2 + 0.08 * letters;
    // The model gives a pause to the word after it. Only the last word has the pause behind it, or on both sides.
    return last && power(start, start + spoken) > power(end - spoken, end) ? [start, start + spoken] : [end - spoken, end];
  };
  return (start, end, letters, last) => {
    const runs: Array<[number, number]> = [];
    for (let f = Math.max(0, Math.floor(start / frame)); f < Math.min(level.length, Math.ceil(end / frame)); f++) {
      if (level[f] < threshold) continue;
      const open = runs[runs.length - 1];
      if (open && f - open[1] < PAUSE_IN_WORD / frame) open[1] = f + 1;
      else runs.push([f, f + 1]);
    }
    if (!runs.length) return fit(start, end, letters, last);
    // What is left over from the neighbouring word is shorter than the word itself.
    const [first, final] = runs.reduce((best, run) => (run[1] - run[0] > best[1] - best[0] ? run : best));
    return fit(Math.max(start, first * frame), Math.min(end, final * frame), letters, last);
  };
}

/** The quietest moment in the middle half of a piece, in samples: where to cut it when the model loses the thread in it. */
export function middlePause(samples: Float32Array, sampleRate: number): number {
  const { level, size } = soundLevels(samples, sampleRate);
  return quietestFrame(level, Math.floor(level.length / 4), Math.ceil((level.length * 3) / 4), Math.round(0.1 / FRAME_SECONDS)) * size;
}

function quietestFrame(level: Float32Array, from: number, to: number, around: number): number {
  let best = to, bestLevel = Infinity;
  for (let f = from; f <= to; f++) {
    let sum = 0;
    for (let k = Math.max(0, f - around); k < Math.min(level.length, f + around); k++) sum += level[k];
    // Of equally quiet moments, take the latest: longer pieces give the model more context.
    if (sum <= bestLevel) { bestLevel = sum; best = f; }
  }
  return best;
}

export function speechWindows(samples: Float32Array, sampleRate: number): SpeechWindow[] {
  const { level, size, threshold, loud } = soundLevels(samples, sampleRate), count = level.length;
  if (loud < SILENT) return [];

  const frames = (seconds: number) => Math.round(seconds / FRAME_SECONDS);
  const spans: Array<[number, number]> = [];
  for (let f = 0; f < count; f++) {
    if (level[f] < threshold) continue;
    const last = spans[spans.length - 1];
    if (last && f - last[1] < frames(LONG_SILENCE)) last[1] = f + 1;
    else spans.push([f, f + 1]);
  }

  return spans.flatMap(([first, last]) => {
    const pieces: SpeechWindow[] = [];
    const end = Math.min(count, last + frames(MARGIN));
    let from = Math.max(0, first - frames(MARGIN));
    while (end - from > frames(MAX_SECONDS)) {
      const cut = quietestFrame(level, from + frames(MIN_SECONDS), from + frames(MAX_SECONDS), frames(0.1));
      pieces.push({ start: from * size, end: cut * size });
      from = cut;
    }
    pieces.push({ start: from * size, end: Math.min(samples.length, end * size) });
    return pieces;
  });
}
