import { getBeatDetectionEngine, type MediaItem } from "@openreel/core";
import { loadAudioBuffer } from "../../utils/load-audio-buffer";
import { mediaBlobOf } from "../source-transcripts/transcribe";

export interface MusicBeats { readonly bpm: number; readonly confidence: number; readonly beats: readonly number[]; readonly downbeats: readonly number[]; readonly duration: number }

const cache = new WeakMap<Blob, Promise<MusicBeats>>();

/** Beat times of a media item, in its own seconds. Measured on this device and remembered for the session. */
export async function analyzeBeats(media: MediaItem): Promise<MusicBeats> {
  const blob = await mediaBlobOf(media);
  if (!blob) throw new Error("Reconnect the source media before looking for beats.");
  const known = cache.get(blob);
  if (known) return known;
  const job = (async () => {
    const buffer = await loadAudioBuffer(new OfflineAudioContext(1, 1, 22_050), blob);
    if (!buffer || buffer.duration < 1) throw new Error("There is not enough sound to find a beat.");
    const result = await getBeatDetectionEngine().analyzeAudioBuffer(buffer);
    return { bpm: result.bpm, confidence: result.confidence, beats: result.beats.map((beat) => beat.time), downbeats: result.downbeats, duration: buffer.duration };
  })();
  cache.set(blob, job);
  job.catch(() => cache.delete(blob));
  return job;
}
