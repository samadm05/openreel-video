import { speechOnly, type MediaItem, type Subtitle } from "@openreel/core";
import { backgroundTasks } from "@openreel/core/tasks/task-registry";
import { loadAudioBuffer } from "../../utils/load-audio-buffer";
import { audioBufferToWhisperSamples, WHISPER_SAMPLE_RATE } from "../../utils/whisper-audio";
import { DEFAULT_WHISPER_MODEL, WHISPER_MODELS, type WhisperModelKey } from "../../workers/whisper-models";
import { isDesktopRenderer } from "../../workers/whisper-threads";
import type { SpokenWord } from "../../workers/whisper-words";
import { withSpeechWorker } from "./speech-worker";

interface WorkerChunk {
  text: string;
  timestamp: [number | null, number | null];
  words?: readonly SpokenWord[];
}

export const mediaBlobOf = async (media: MediaItem): Promise<Blob | null> =>
  media.blob ?? (media.fileHandle ? await media.fileHandle.getFile().catch(() => null) : null);

/** Whisper phrases as cues in source seconds. Without word times, the transcript model estimates them and says so. */
export function chunksToCues(chunks: readonly WorkerChunk[], duration: number, idPrefix: string): Subtitle[] {
  const cues: Subtitle[] = [];
  for (const chunk of chunks) {
    const text = chunk.text.trim();
    if (!text) continue;
    const startTime = Math.max(0, chunk.timestamp?.[0] ?? 0);
    const rawEnd = chunk.timestamp?.[1] ?? startTime + 3;
    const endTime = Math.max(startTime + 0.05, duration > 0 ? Math.min(duration, rawEnd) : rawEnd);
    const words = chunk.words?.map((word) => ({ text: word.text, startTime: word.start, endTime: word.end }));
    cues.push({ id: `${idPrefix}-${cues.length}`, text, startTime, endTime, ...(words?.length ? { words } : {}) });
  }
  return cues;
}

export interface TranscribeOptions {
  model?: WhisperModelKey;
  language?: string;
  signal?: AbortSignal;
  onProgress?: (fraction: number | null, message: string) => void;
}

/** Transcribe one media item's first audio track with the on-device Whisper worker (the Auto Caption pipeline). */
export async function transcribeMediaItem(media: MediaItem, options: TranscribeOptions = {}): Promise<Subtitle[]> {
  const blob = await mediaBlobOf(media);
  if (!blob) throw new Error("Reconnect the source media before transcribing it.");
  const model = options.model ?? DEFAULT_WHISPER_MODEL;
  // Decoding straight to the rate of the model keeps an hour of sound small and takes no time on this thread.
  const context = new OfflineAudioContext(1, 1, WHISPER_SAMPLE_RATE);
  const buffer = await loadAudioBuffer(context, blob, {
    onProgress: (p) => options.onProgress?.(p.progress * 0.2, p.message),
  });
  if (!buffer) throw new Error("The audio of this clip could not be decoded.");
  const samples = audioBufferToWhisperSamples(buffer);
  const chunks = await withSpeechWorker(model, (worker, loaded) => new Promise<WorkerChunk[]>((resolve, reject) => {
    const requestId = crypto.randomUUID();
    const listening = new AbortController(), { signal } = listening;
    const settle = <T>(finish: (value: T) => void) => (value: T) => { listening.abort(); finish(value); };
    const succeed = settle(resolve), fail = settle<unknown>(reject);
    const abort = () => fail(new DOMException("Aborted", "AbortError"));
    if (options.signal?.aborted) return abort();
    options.signal?.addEventListener("abort", abort, { once: true, signal });
    options.onProgress?.(loaded ? 0.5 : 0.2, loaded ? "Transcribing on this device…" : `Loading ${WHISPER_MODELS[model].shortLabel}…`);
    worker.addEventListener("message", (event: MessageEvent<Record<string, unknown>>) => {
      if (event.data.requestId !== requestId) return;
      const type = event.data.type;
      if (type === "model-progress") {
        const value = Number(event.data.progress ?? 0);
        options.onProgress?.(0.2 + Math.min(1, value > 1 ? value / 100 : value) * 0.3, "Loading the speech model…");
      } else if (type === "transcription-progress") options.onProgress?.(0.5 + 0.5 * Math.min(1, Math.max(0, Number(event.data.progress ?? 0))), "Transcribing on this device…");
      else if (type === "result") succeed((event.data.chunks as WorkerChunk[] | undefined) ?? []);
      else if (type === "error") fail(new Error(String(event.data.message ?? "Local transcription failed.")));
    }, { signal });
    // The worker itself broke down, for example because it could not be loaded.
    worker.addEventListener("error", (event) => fail(new Error(event.message || "The speech model stopped unexpectedly.")), { signal });
    worker.postMessage({
      requestId,
      type: "transcribe",
      audio: samples,
      model,
      language: options.language,
      desktop: isDesktopRenderer(),
    });
  }));
  return speechOnly(chunksToCues(chunks, buffer.duration, `st-${media.id.slice(0, 8)}`));
}

/** Transcribe as a tracked background task, so it shows in the Background Tasks panel and can be cancelled. */
export const transcribeMediaTracked = (media: MediaItem, options: Omit<TranscribeOptions, "signal"> = {}): Promise<Subtitle[]> =>
  backgroundTasks.track({ kind: "transcription", source: "transcription", title: `Transcribing ${media.name}` }, (ctx) =>
    transcribeMediaItem(media, {
      ...options,
      signal: ctx.signal,
      onProgress: (fraction, message) => {
        ctx.progress(fraction, message);
        options.onProgress?.(fraction, message);
      },
    }),
  );
