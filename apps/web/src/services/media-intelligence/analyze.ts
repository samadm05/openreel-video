import {
  analyzeAudioActivity, buildShots, frameDifference, measureFrame, MEDIA_ANALYSIS_VERSION,
  type AudioAnalysis, type FrameSample, type MediaAnalysis,
} from "@openreel/core/intelligence";
import { createAbortError, detectSceneTransitions, detectSceneTransitionsInWorker, initializeMediaEngine, type MediaItem, type MessagePortLike } from "@openreel/core";
import { loadAudioBuffer } from "../../utils/load-audio-buffer";
import { mediaBlobOf } from "../source-transcripts/transcribe";

/** Width of the frames used for measurement. Small enough to be quick, large enough to judge focus. */
const SAMPLE_WIDTH = 160;
/** Audio is measured at speech bandwidth: a third of the memory of a full-rate decode. */
const AUDIO_RATE = 16_000;
const METRIC_INTERVAL = 0.5;

export interface AnalyzeOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (fraction: number, message: string) => void;
}

/** Frames looked at per second. Long recordings are sampled more sparsely so an hour of footage stays practical. */
export const sceneSampleRate = (duration: number): number => (duration <= 600 ? 5 : duration <= 2400 ? 3 : 2);

function openWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  try { return new Worker(new URL("../../workers/scene-detection.worker.ts", import.meta.url), { type: "module", name: "openreel-footage-analysis" }); } catch { return null; }
}

async function analyzePicture(media: MediaItem, blob: Blob, duration: number, options: AnalyzeOptions) {
  const { signal } = options;
  const engine = await initializeMediaEngine();
  const decoderId = `footage-${crypto.randomUUID()}`;
  let worker: Worker | null = null;
  try {
    const decoder = await engine.createExportDecoder(decoderId, blob, SAMPLE_WIDTH);
    if (!decoder) throw new Error("This video cannot be decoded for analysis.");
    const samples = new Map<number, FrameSample>();
    let previous: { time: number; frame: { data: Uint8ClampedArray; width: number; height: number } } | null = null;
    const sampler = async (time: number) => {
      if (signal?.aborted) throw createAbortError();
      const canvas = await decoder.getFrame(time);
      const context = canvas?.getContext("2d", { willReadFrequently: true });
      if (!canvas || !context) return null;
      const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
      const frame = { data, width, height };
      // The detector re-reads short stretches around possible edits; measure on a steady grid only.
      if (!previous || time - previous.time >= METRIC_INTERVAL - 1e-3) {
        const elapsed = previous ? time - previous.time : 0;
        const motion = previous && elapsed > 0 && elapsed < 4 ? frameDifference(previous.frame, frame) / elapsed : 0;
        samples.set(time, { time, ...measureFrame(frame), motion });
        previous = { time, frame };
      }
      return frame;
    };
    const rate = media.metadata.frameRate;
    const detection = {
      startTime: 0, endTime: duration, frameRate: Number.isFinite(rate) && rate >= 1 && rate <= 120 ? rate : 30,
      sampleRate: sceneSampleRate(duration), sensitivity: 0.5, minSceneLength: 0.5, detectDissolves: true, detectFades: true,
    };
    const onProgress = (p: { fraction: number }) => options.onProgress?.(p.fraction, "Looking at the picture");
    worker = openWorker();
    const result = worker
      ? await detectSceneTransitionsInWorker({ port: worker as unknown as MessagePortLike, sampler, options: detection, signal, onProgress })
      : await detectSceneTransitions({ ...detection, sampler, signal, onProgress });
    return buildShots([...samples.values()].sort((a, b) => a.time - b.time), result.edits.map((edit) => edit.time), duration);
  } finally {
    worker?.terminate();
    engine.disposeExportDecoder(decoderId);
  }
}

async function analyzeStill(blob: Blob) {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE_WIDTH;
    canvas.height = Math.max(1, Math.round((SAMPLE_WIDTH * bitmap.height) / Math.max(1, bitmap.width)));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Image analysis needs a 2D canvas.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
    return buildShots([{ time: 0, ...measureFrame({ data, width, height }), motion: 0 }], [], 1);
  } finally { bitmap.close(); }
}

/** Decode a media item's first audio track to mono speech-rate samples and find where it sounds. Null without audio. */
export async function analyzeSound(blob: Blob): Promise<AudioAnalysis | null> {
  const context = new OfflineAudioContext(1, 1, AUDIO_RATE);
  const buffer = await loadAudioBuffer(context, blob);
  if (!buffer || buffer.length === 0) return null;
  return analyzeAudioActivity(Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)), buffer.sampleRate);
}

/** Look at and listen to one media item on this device. Nothing is uploaded. */
export async function analyzeMediaItem(media: MediaItem, mediaHash: string, options: AnalyzeOptions = {}): Promise<MediaAnalysis> {
  const blob = await mediaBlobOf(media);
  if (!blob) throw new Error("Reconnect the source media before analyzing it.");
  const duration = media.type === "image" ? 0 : media.metadata.duration;
  if (media.type !== "image" && !(duration > 0)) throw new Error("The length of this media is unknown, so it cannot be analyzed.");
  const picture = media.type === "audio" ? 0 : media.type === "video" ? 0.85 : 1;
  const shots = media.type === "audio" ? [] : media.type === "image" ? await analyzeStill(blob)
    : await analyzePicture(media, blob, duration, { ...options, onProgress: (f, m) => options.onProgress?.(f * picture, m) });
  if (options.signal?.aborted) throw createAbortError();
  let audio: AudioAnalysis | null = null;
  if (media.type !== "image" && (media.type === "audio" || media.metadata.channels > 0)) {
    options.onProgress?.(picture, "Listening to the sound");
    audio = await analyzeSound(blob);
  }
  if (options.signal?.aborted) throw createAbortError();
  options.onProgress?.(1, "Done");
  return { version: MEDIA_ANALYSIS_VERSION, mediaHash, mediaType: media.type, duration, createdAt: Date.now(), shots, audio, notes: [] };
}
