import { DEFAULT_DIALOGUE_TARGET_LUFS } from "../audio/essential-sound";
import { MAX_CLIP_VOLUME } from "../audio/loudness/clip-normalize";
import type { FirstCutPlan } from "./first-cut-parts";

/** How loud a stretch of sound is as it was recorded. */
export interface SoundLevel { readonly lufs: number; readonly peakDb: number }
/** By `framingKey` for what is spoken, by media id for music. */
export type CutLevels = ReadonlyMap<string, SoundLevel>;

/** Peaks stay below this, so that turning speech up does not distort it. */
const CEILING_DB = -1.5;
/** One line may be turned up this much more or less than the rest of its recording. More would make the background jump. */
const LINE_SPREAD_DB = 6;
/** Music against the voice where nobody speaks. Ducking takes it down from there while somebody does. */
const MUSIC_OVER_VOICE_DB = { voiceover: 3, talking: -4 } as const;

const toVolume = (db: number) => Math.round(Math.min(MAX_CLIP_VOLUME, 10 ** (db / 20)) * 1000) / 1000;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Average loudness of stretches of different length. */
function average(parts: readonly { readonly lufs: number; readonly duration: number }[]): number {
  const time = parts.reduce((sum, p) => sum + p.duration, 0);
  return 10 * Math.log10(parts.reduce((sum, p) => sum + p.duration * 10 ** (p.lufs / 10), 0) / time);
}

export interface SpokenRange { readonly key: string; readonly mediaId: string; readonly duration: number }

/**
 * Clip volumes that bring every spoken line to one loudness and set the music against it. Lines and music that were
 * not measured, or are silent, are left out and keep the volume they would have had.
 */
export function planLevels(approach: FirstCutPlan["approach"], spoken: readonly SpokenRange[], musicId: string | null, levels: CutLevels): { voice: ReadonlyMap<string, number>; music: number | null } {
  const heard = spoken.flatMap((range) => {
    const level = levels.get(range.key);
    return level && Number.isFinite(level.lufs) && range.duration > 0 ? [{ ...range, ...level }] : [];
  });
  const usual = new Map([...new Set(heard.map((r) => r.mediaId))].map((id) => [id, DEFAULT_DIALOGUE_TARGET_LUFS - average(heard.filter((r) => r.mediaId === id))]));
  const lines = heard.map((range) => {
    const base = usual.get(range.mediaId)!, wanted = clamp(DEFAULT_DIALOGUE_TARGET_LUFS - range.lufs, base - LINE_SPREAD_DB, base + LINE_SPREAD_DB);
    const volume = toVolume(Math.min(wanted, Math.max(0, CEILING_DB - range.peakDb)));
    return { ...range, volume, lufs: range.lufs + 20 * Math.log10(volume) };
  });
  const music = musicId ? levels.get(musicId) : undefined;
  return {
    voice: new Map(lines.map((line) => [line.key, line.volume])),
    music: approach !== "montage" && lines.length && music && Number.isFinite(music.lufs)
      ? toVolume(Math.min(average(lines) + MUSIC_OVER_VOICE_DB[approach] - music.lufs, CEILING_DB - music.peakDb)) : null,
  };
}
