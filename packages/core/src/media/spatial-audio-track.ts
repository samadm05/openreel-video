/**
 * A phone that records Spatial Audio stores the same sound twice: a stereo AAC track every player understands, and after it a
 * four-channel copy in Apple's positional format, which no browser and no FFmpeg build decodes. The copy is not another microphone:
 * counted as one, a single clip arrives on the timeline with four silent sound clips beside the real one.
 */
export const SPATIAL_AUDIO_CODEC = "apac";

/** The stream line FFmpeg prints for such a track: `Audio: none (apac / 0x63617061)`. */
export const isSpatialAudioLogLine = (line: string): boolean => /Audio:.*\(apac \//.test(line);

/**
 * The tracks without spatial copies. Only copies at the end are left out, because a clip refers to a track by its place in the file;
 * a file that has nothing else keeps them all.
 */
export function withoutSpatialAudioCopies<T>(tracks: readonly T[], codecOf: (track: T) => unknown): T[] {
  let end = tracks.length;
  while (end > 0 && codecOf(tracks[end - 1]) === SPATIAL_AUDIO_CODEC) end -= 1;
  return end > 0 ? tracks.slice(0, end) : [...tracks];
}
