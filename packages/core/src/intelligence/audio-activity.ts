import type { TimeRange } from "../captions/transcript";
import type { AudioAnalysis } from "./types";

export const AUDIO_WINDOW_SECONDS = 0.05;
const SILENCE_DB = -100;

/** RMS level in dBFS for consecutive 50 ms windows, over all channels. */
export function windowLevels(channels: readonly Float32Array[], sampleRate: number, windowSeconds = AUDIO_WINDOW_SECONDS): Float32Array {
  const length = channels[0]?.length ?? 0;
  const size = Math.max(1, Math.round(sampleRate * windowSeconds));
  const levels = new Float32Array(Math.ceil(length / size));
  for (let w = 0; w < levels.length; w++) {
    const from = w * size;
    const to = Math.min(length, from + size);
    let energy = 0;
    for (const channel of channels) for (let i = from; i < to; i++) energy += channel[i] * channel[i];
    const mean = energy / Math.max(1, (to - from) * channels.length);
    levels[w] = mean > 1e-10 ? 10 * Math.log10(mean) : SILENCE_DB;
  }
  return levels;
}

const percentile = (sorted: Float32Array, p: number) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : SILENCE_DB;

export interface AudioActivityOptions {
  /** Fixed silence level in dBFS. Without one it is derived from the file's own noise floor. */
  readonly thresholdDb?: number;
  /** Gaps shorter than this stay part of the surrounding activity. Default 0.35 s. */
  readonly minSilence?: number;
  /** Bursts shorter than this (clicks, bumps) do not count as activity. Default 0.12 s. */
  readonly minActivity?: number;
}

/**
 * Find where something is being said (or otherwise clearly sounding) and where it is quiet. The default
 * threshold sits between the file's own noise floor and its typical loud level, so a quiet phone recording and a
 * hot studio track both split at their pauses.
 */
export function analyzeAudioActivity(
  channels: readonly Float32Array[],
  sampleRate: number,
  options: AudioActivityOptions = {},
): AudioAnalysis {
  const levels = windowLevels(channels, sampleRate);
  const duration = (channels[0]?.length ?? 0) / sampleRate;
  const sorted = Float32Array.from(levels).sort();
  const noiseFloorDb = percentile(sorted, 0.1);
  const typicalDb = percentile(sorted, 0.5);
  const loudDb = percentile(sorted, 0.95);
  const peakDb = sorted.length ? sorted[sorted.length - 1] : SILENCE_DB;
  const range = loudDb - noiseFloorDb;
  const steady = range < 8;
  const thresholdDb = options.thresholdDb ?? (steady
    ? (loudDb > -50 ? noiseFloorDb - 6 : loudDb + 1)
    : Math.min(loudDb - 6, Math.max(-60, noiseFloorDb + Math.max(6, range * 0.4))));
  const minSilence = options.minSilence ?? 0.35;
  const minActivity = options.minActivity ?? 0.12;

  const loud: { start: number; end: number }[] = [];
  for (let w = 0; w < levels.length; w++) {
    if (levels[w] < thresholdDb) continue;
    const start = w * AUDIO_WINDOW_SECONDS;
    const end = Math.min(duration, start + AUDIO_WINDOW_SECONDS);
    const last = loud[loud.length - 1];
    if (last && start - last.end < minSilence - 1e-6) last.end = end;
    else loud.push({ start, end });
  }
  const activity: TimeRange[] = loud.filter((r) => r.end - r.start >= minActivity - 1e-6);
  const silences: TimeRange[] = [];
  let cursor = 0;
  for (const range of activity) {
    if (range.start - cursor >= minSilence - 1e-6) silences.push({ start: cursor, end: range.start });
    cursor = range.end;
  }
  if (duration - cursor >= minSilence - 1e-6) silences.push({ start: cursor, end: duration });
  return { peakDb, typicalDb, noiseFloorDb, thresholdDb, activity, silences, steady };
}

export interface SilenceCutOptions {
  /** Only silences at least this long are cut. Default 0.5 s. */
  readonly minSilence?: number;
  /** Quiet kept on each side of a cut so speech does not butt up. Default 0.12 s. */
  readonly padding?: number;
}

/** The parts of the silences worth cutting, leaving breathing room around the sound that remains. */
export function silenceCuts(silences: readonly TimeRange[], within: TimeRange, options: SilenceCutOptions = {}): TimeRange[] {
  const minSilence = options.minSilence ?? 0.5;
  const padding = options.padding ?? 0.12;
  const cuts: TimeRange[] = [];
  for (const silence of silences) {
    const start = Math.max(within.start, silence.start);
    const end = Math.min(within.end, silence.end);
    if (end - start < minSilence - 1e-6) continue;
    // No breathing room is needed where the clip itself starts or ends.
    const from = start <= within.start + 1e-6 ? start : start + padding;
    const to = end >= within.end - 1e-6 ? end : end - padding;
    if (to - from >= 0.05) cuts.push({ start: from, end: to });
  }
  return cuts;
}
