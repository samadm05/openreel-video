import { mergeTimeRanges, type TimeRange, type TranscriptWord } from "../captions/transcript";
import type { Project } from "../types/project";
import type { Clip, Subtitle, Track } from "../types/timeline";
import { silenceCuts } from "./audio-activity";
import { buildCaptions, hasLinearForwardTime, wordsInClip, type CaptionBuildOptions, type TimedWord } from "./caption-build";
import type { AudioAnalysis } from "./types";

/** Relates what is said and heard in source files to the open sequence. Pure: nothing here changes the project. */
export interface PlacedClip { readonly clip: Clip; readonly track: Track }

const isMusic = ({ clip, track }: PlacedClip) =>
  clip.audioType === "music" || clip.audioType === "sfx" || clip.audioType === "ambience" || track.role === "music" || track.role === "effects";

/**
 * Clips whose own sound is heard, in timeline order. A picture clip and its linked sound clip play the same source at
 * the same time, so only one of the pair is returned.
 */
export function audibleClips(project: Project, clipIds?: readonly string[]): PlacedClip[] {
  const { tracks } = project.timeline;
  const solo = tracks.some((track) => track.solo);
  const wanted = clipIds ? new Set(clipIds) : null;
  const seen = new Set<string>();
  return tracks
    .filter((track) => !track.muted && (!solo || track.solo) && (track.type === "video" || track.type === "audio"))
    .flatMap((track) => track.clips.filter((clip) => clip.volume > 0 && (!wanted || wanted.has(clip.id))).map((clip) => ({ clip, track })))
    .sort((a, b) => a.clip.startTime - b.clip.startTime)
    .filter(({ clip }) => {
      const key = `${clip.mediaId}|${clip.startTime.toFixed(2)}|${clip.inPoint.toFixed(2)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** Words heard on the sequence, from the source transcripts of the clips that are audible. */
export function wordsOnTimeline(project: Project, transcripts: ReadonlyMap<string, readonly TranscriptWord[]>, clipIds?: readonly string[]): TimedWord[] {
  return audibleClips(project, clipIds)
    .filter((placed) => !isMusic(placed))
    .flatMap(({ clip }) => wordsInClip(clip, transcripts.get(clip.mediaId) ?? []))
    .sort((a, b) => a.start - b.start);
}

export interface TimelineCaptionResult { readonly subtitles: Subtitle[]; readonly added: number; readonly replaced: number; readonly wordCount: number }

/**
 * Captions for what is said on the sequence. Existing captions on the default caption track that overlap the captioned
 * clips are replaced; captions elsewhere, and other caption tracks, are kept.
 */
export function captionTimeline(
  project: Project,
  transcripts: ReadonlyMap<string, readonly TranscriptWord[]>,
  options: CaptionBuildOptions & { readonly clipIds?: readonly string[] },
): TimelineCaptionResult {
  const words = wordsOnTimeline(project, transcripts, options.clipIds);
  const added = buildCaptions(words, options);
  const covered = audibleClips(project, options.clipIds).filter(({ clip }) => transcripts.has(clip.mediaId)).map(({ clip }) => clip);
  const kept = project.timeline.subtitles.filter((cue) =>
    !!cue.captionTrackId || !covered.some((clip) => cue.startTime < clip.startTime + clip.duration - 1e-3 && cue.endTime > clip.startTime + 1e-3));
  return {
    subtitles: [...kept, ...added].sort((a, b) => a.startTime - b.startTime),
    added: added.length, replaced: project.timeline.subtitles.length - kept.length, wordCount: words.length,
  };
}

export interface TimelineSilenceOptions {
  readonly clipIds?: readonly string[];
  /** Shortest pause to cut, in sequence seconds. Default 0.6. */
  readonly minSilence?: number;
  /** Quiet kept on each side of the sound. Default 0.12. */
  readonly padding?: number;
}

export interface TimelineSilencePlan {
  readonly ranges: readonly TimeRange[];
  readonly skipped: readonly { readonly clipId: string; readonly reason: string }[];
  /** Music or other beds that a cut would also shorten. */
  readonly bedClipIds: readonly string[];
}

const subtract = (ranges: readonly TimeRange[], holes: readonly TimeRange[]): TimeRange[] => {
  let out = [...ranges];
  for (const hole of holes) out = out.flatMap((r) => hole.end <= r.start || hole.start >= r.end ? [r] : [
    ...(hole.start > r.start ? [{ start: r.start, end: hole.start }] : []),
    ...(hole.end < r.end ? [{ start: hole.end, end: r.end }] : []),
  ]);
  return out;
};

/**
 * Pauses that can be cut from the whole sequence: quiet in the chosen clips and nobody else speaking at that moment.
 * Clips without any clear sound (silent b-roll, steady music) are never treated as one long pause.
 */
export function planTimelineSilence(project: Project, sounds: ReadonlyMap<string, AudioAnalysis>, options: TimelineSilenceOptions = {}): TimelineSilencePlan {
  const minSilence = Math.max(0.1, options.minSilence ?? 0.6);
  const padding = Math.max(0, options.padding ?? 0.12);
  const chosen = new Set(options.clipIds);
  const skipped: { clipId: string; reason: string }[] = [];
  const quiet: TimeRange[] = [], active: TimeRange[] = [], beds: string[] = [];
  for (const placed of audibleClips(project)) {
    const { clip } = placed;
    const target = !options.clipIds || chosen.has(clip.id);
    const sound = sounds.get(clip.mediaId);
    const whole = { start: clip.startTime, end: clip.startTime + clip.duration };
    const skip = (reason: string) => { if (target) skipped.push({ clipId: clip.id, reason }); };
    if (isMusic(placed)) { beds.push(clip.id); if (options.clipIds) skip("It is music or an effect."); continue; }
    if (!sound) { skip("Its sound has not been analyzed or it has none."); if (options.clipIds) continue; active.push(whole); continue; }
    if (sound.steady) { beds.push(clip.id); skip("Its level is steady, so pauses cannot be told apart from sound."); continue; }
    if (!hasLinearForwardTime(clip)) { skip("Reversed clips, speed ramps and freeze frames are not supported."); active.push(whole); continue; }
    const speed = clip.speed ?? 1;
    const window = { start: clip.inPoint, end: clip.outPoint };
    const toTimeline = (range: TimeRange): TimeRange => ({
      start: Math.max(whole.start, clip.startTime + (range.start - clip.inPoint) / speed),
      end: Math.min(whole.end, clip.startTime + (range.end - clip.inPoint) / speed),
    });
    const heard = sound.activity.filter((range) => range.end > window.start && range.start < window.end).map(toTimeline).filter((r) => r.end > r.start);
    if (!heard.length) { skip("There is no clear sound in it."); continue; }
    active.push(...heard.map((r) => ({ start: r.start - padding, end: r.end + padding })));
    if (target) quiet.push(...silenceCuts(sound.silences, window, { minSilence: minSilence * speed, padding: padding * speed }).map(toTimeline));
  }
  const fps = project.settings.frameRate > 0 ? project.settings.frameRate : 30;
  // Whole frames, rounded inwards, so a cut never touches the sound next to it.
  const ranges = subtract(mergeTimeRanges(quiet), active)
    .map((r) => ({ start: Math.ceil(r.start * fps - 1e-6) / fps, end: Math.floor(r.end * fps + 1e-6) / fps }))
    .filter((r) => r.end - r.start >= Math.min(0.1, minSilence / 2));
  const last = Math.max(0, ...ranges.map((r) => r.end));
  return { ranges, skipped, bedClipIds: ranges.length ? beds.filter((id) => project.timeline.tracks.some((t) => t.clips.some((c) => c.id === id && c.startTime < last))) : [] };
}
