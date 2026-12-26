import { measureLoudness, type MediaItem, type Project } from "@openreel/core";
import { framingKey, type CutLevels, type FirstCutSegment, type SoundLevel } from "@openreel/core/intelligence";
import type { CutFinish, PrepareOptions } from "./first-cut-service";

/** Loudness needs no more than speech bandwidth, and it keeps long recordings small in memory. */
const RATE = 16_000;

export interface SoundLevelOptions extends PrepareOptions {
  /** Test seam: decoding needs a browser. */
  readonly decode?: (media: MediaItem) => Promise<AudioBuffer | null>;
}

async function decodeSound(media: MediaItem): Promise<AudioBuffer | null> {
  const [{ mediaBlobOf }, { loadAudioBuffer }] = await Promise.all([import("../source-transcripts/transcribe"), import("../../utils/load-audio-buffer")]);
  const blob = await mediaBlobOf(media);
  return blob ? loadAudioBuffer(new OfflineAudioContext(1, 1, RATE), blob) : null;
}

function levelOf(buffer: AudioBuffer, start = 0, end = buffer.duration): SoundLevel {
  const from = Math.max(0, Math.floor(start * buffer.sampleRate)), to = Math.min(buffer.length, Math.ceil(end * buffer.sampleRate));
  const { integrated, truePeak } = measureLoudness(Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i).subarray(from, to)), buffer.sampleRate);
  return { lufs: integrated, peakDb: truePeak };
}

/**
 * How loud the kept sound of these cuts and their music is, so that speech can be brought to one level with the music
 * set against it. A file that cannot be measured is left out and keeps its recorded level.
 */
export async function measureLevels(project: Project, finish: Pick<CutFinish, "musicMediaId">, cuts: readonly { readonly segments: readonly FirstCutSegment[] }[], options: SoundLevelOptions = {}): Promise<CutLevels> {
  const levels = new Map<string, SoundLevel>(), decode = options.decode ?? decodeSound;
  const kept = cuts.flatMap((cut) => cut.segments).filter((s) => s.keepAudio && s.mediaType === "video");
  if (!kept.length) return levels;
  const ids = [...new Set([...kept.map((s) => s.mediaId), ...(finish.musicMediaId ? [finish.musicMediaId] : [])])];
  for (const [index, id] of ids.entries()) {
    options.signal?.throwIfAborted();
    options.onProgress?.(index / ids.length, "Balancing voice and music");
    const media = project.mediaLibrary.items.find((item) => item.id === id);
    const buffer = media ? await decode(media).catch(() => null) : null;
    if (!buffer) continue;
    if (id === finish.musicMediaId) levels.set(id, levelOf(buffer));
    for (const segment of kept) if (segment.mediaId === id && !levels.has(framingKey(segment))) levels.set(framingKey(segment), levelOf(buffer, segment.sourceStart, segment.sourceEnd));
  }
  return levels;
}
