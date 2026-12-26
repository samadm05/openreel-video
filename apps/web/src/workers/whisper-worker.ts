/// <reference lib="webworker" />

import { env, pipeline, Tensor } from "@huggingface/transformers";
import { isSoftwareGpuAdapter, requestRenderAdapter } from "@openreel/core/video/renderer-factory";
import {
  DEFAULT_WHISPER_MODEL,
  WHISPER_MODELS,
  isWhisperModelKey,
  type WhisperModelKey,
} from "./whisper-models";
import { middlePause, soundTrimmer, speechWindows } from "./speech-windows";
import { ortWasmPathsFor, pickOnnxThreads } from "./whisper-threads";
import { encodeOnce, type WhisperEncoder } from "./whisper-encoding";
import { addMissedSpeech, cropAttentionToSound, CROPS_TOO_LATE, phrasesFromWords, phrasesWithoutWords, wordTimesHold, type WhisperChunk, type WhisperPhrase, type WordAligner } from "./whisper-words";

const MODEL_HOST = "https://huggingface.co/";

env.allowLocalModels = false;
env.allowRemoteModels = true;
env.remoteHost = MODEL_HOST;
env.remotePathTemplate = "{model}/resolve/{revision}/";
env.useBrowserCache = true;
// transformers.js defaults to fetching the onnxruntime WASM from a CDN; use the one set the app ships instead (works offline).
if (env.backends.onnx.wasm) env.backends.onnx.wasm.wasmPaths = ortWasmPathsFor(self.location.href, import.meta.env.DEV);

let threadsConfigured = false;
/** Desktop-only multi-threaded ONNX wasm; the main thread tells us via `desktop`. */
function configureThreads(desktop: boolean): void {
  if (threadsConfigured) return;
  threadsConfigured = true;
  if (!desktop || !self.crossOriginIsolated) return;
  const onnxWasm = env.backends.onnx.wasm;
  if (onnxWasm) {
    onnxWasm.numThreads = pickOnnxThreads(true, navigator.hardwareConcurrency, true);
    onnxWasm.proxy = false;
  }
}

interface WhisperOutput {
  text: string;
  chunks?: WhisperChunk[];
}

interface WhisperPipeline {
  (audio: Float32Array, options: Record<string, unknown>): Promise<WhisperOutput | WhisperOutput[]>;
  processor: (audio: Float32Array) => Promise<{ input_features: Tensor }>;
  model: ((inputs: Record<string, Tensor | undefined>) => Promise<{ logits: Tensor }>) & WordAligner & WhisperEncoder & {
    generation_config?: { lang_to_id?: Record<string, number>; decoder_start_token_id?: number } | null;
  };
}
const openPipeline = pipeline as unknown as (
  task: string,
  model: string,
  options: Record<string, unknown>,
) => Promise<WhisperPipeline>;
const createPipeline: typeof openPipeline = async (...args) => {
  const transcriber = await openPipeline(...args);
  if (env.version === CROPS_TOO_LATE) cropAttentionToSound(transcriber.model);
  return transcriber;
};
interface LoadedWhisperModel {
  readonly transcriber: WhisperPipeline;
  readonly backend: "webgpu" | "wasm";
}

const transcriberPromises = new Map<
  WhisperModelKey,
  Promise<LoadedWhisperModel>
>();

function post(requestId: string, payload: Record<string, unknown>): void {
  self.postMessage({ requestId, ...payload });
}

function progressCallback(requestId: string) {
  return (event: Record<string, unknown>) => {
    post(requestId, {
      type: "model-progress",
      status: event.status,
      file: event.file,
      progress: event.progress,
      loaded: event.loaded,
      total: event.total,
    });
  };
}

async function createWhisperModel(
  requestId: string,
  modelKey: WhisperModelKey,
): Promise<LoadedWhisperModel> {
  const modelId = WHISPER_MODELS[modelKey].id;
  // A GPU emulated in software runs the model many times slower than the CPU does directly.
  const adapter = modelKey === "accurate" ? await requestRenderAdapter() : null;

  if (adapter && !isSoftwareGpuAdapter(adapter)) {
    try {
      const transcriber = await createPipeline(
        "automatic-speech-recognition",
        modelId,
        {
          device: "webgpu",
          dtype: "q4",
          progress_callback: progressCallback(requestId),
        },
      );
      return { transcriber, backend: "webgpu" };
    } catch (error) {
      console.warn("[Whisper] WebGPU unavailable; falling back to WASM", error);
    }
  }

  const transcriber = await createPipeline(
    "automatic-speech-recognition",
    modelId,
    {
      device: "wasm",
      dtype: "q4",
      progress_callback: progressCallback(requestId),
    },
  );
  return { transcriber, backend: "wasm" };
}

function loadModel(
  requestId: string,
  modelKey: WhisperModelKey,
): Promise<LoadedWhisperModel> {
  let modelPromise = transcriberPromises.get(modelKey);
  if (!modelPromise) {
    modelPromise = createWhisperModel(requestId, modelKey);
    transcriberPromises.set(modelKey, modelPromise);
    modelPromise.catch(() => {
      transcriberPromises.delete(modelKey);
    });
  }
  return modelPromise;
}

const SAMPLE_RATE = 16_000;
/** Seconds a piece needs for a second try in two halves. */
const SPLIT_FROM = 8;
/** Listening to a few places is enough to tell the language. */
const LANGUAGE_SAMPLES = 3;

/** The spoken language, as the model hears it. The library itself assumes English when no language is given. */
async function detectLanguage(transcriber: WhisperPipeline, pieces: readonly Float32Array[], encode: (piece: Float32Array) => Promise<Encoding>): Promise<string | undefined> {
  const { lang_to_id: languages, decoder_start_token_id: startToken } = transcriber.model.generation_config ?? {};
  if (!languages || startToken === undefined) return undefined;
  const entries = Object.entries(languages);
  const step = Math.max(1, Math.floor(pieces.length / LANGUAGE_SAMPLES));
  const totals = entries.map(() => 0);
  for (const piece of pieces.filter((_, i) => i % step === 0).slice(0, LANGUAGE_SAMPLES)) {
    const { logits } = await transcriber.model({ ...(await encode(piece)), decoder_input_ids: new Tensor("int64", [BigInt(startToken)], [1, 1]) });
    const scores = (logits.data as Float32Array).slice(-logits.dims[logits.dims.length - 1]);
    const heard = entries.map(([, id]) => scores[id]), top = Math.max(...heard);
    const weights = heard.map((score) => Math.exp(score - top)), sum = weights.reduce((a, b) => a + b, 0);
    weights.forEach((weight, i) => { totals[i] += weight / sum; });
  }
  // "<|en|>" → "en"
  return entries[totals.indexOf(Math.max(...totals))][0].slice(2, -2);
}

interface Encoding { readonly input_features: Tensor; readonly encoder_outputs: Tensor | undefined }

async function transcribe(transcriber: WhisperPipeline, audio: Float32Array, language: string | undefined, onProgress: (fraction: number) => void): Promise<WhisperPhrase[]> {
  const windows = speechWindows(audio, SAMPLE_RATE);
  if (!windows.length) return [];
  const encode = async (piece: Float32Array): Promise<Encoding> => {
    const { input_features } = await transcriber.processor(piece);
    return { input_features, encoder_outputs: await encodeOnce(transcriber.model, input_features) };
  };
  const pieces = windows.map(({ start, end }) => audio.subarray(start, end));
  /** What was heard while finding the language, until its piece is written down. */
  const known = new Map<Float32Array, Encoding>();
  const spoken = language ?? await detectLanguage(transcriber, pieces, async (piece) => {
    const encoding = await encode(piece);
    known.set(piece, encoding);
    return encoding;
  }).catch((error) => {
    console.warn("[Whisper] The language could not be detected", error);
    return undefined;
  });
  const run = async (piece: Float32Array, { encoder_outputs }: Encoding, timestamps: "word" | true) => {
    const output = await transcriber(piece, { language: spoken, task: "transcribe", return_timestamps: timestamps, encoder_outputs });
    return (Array.isArray(output) ? output[0] : output).chunks ?? [];
  };
  const heard = soundTrimmer(audio, SAMPLE_RATE);
  const listen = async (start: number, end: number, split: boolean, piece = audio.subarray(start, end)): Promise<WhisperPhrase[]> => {
    const encoding = known.get(piece) ?? await encode(piece);
    known.delete(piece);
    const offset = start / SAMPLE_RATE, length = piece.length / SAMPLE_RATE;
    try {
      const words = await run(piece, encoding, "word");
      if (wordTimesHold(words, length)) return phrasesFromWords(words, offset, length, heard);
      // The model lost the thread, often over a line that is said again and again. In shorter pieces it mostly finds it.
      if (split && length >= SPLIT_FROM) {
        const middle = start + middlePause(piece, SAMPLE_RATE);
        return [...(await listen(start, middle, false)), ...(await listen(middle, end, false))];
      }
      throw new Error("The word times do not fit the recording.");
    } catch (error) {
      console.warn("[Whisper] No word times for this part; using phrase times", error);
      return phrasesWithoutWords(await run(piece, encoding, true), offset, length);
    }
  };
  const listenAgain = async (from: number, to: number): Promise<WhisperPhrase[]> => {
    const piece = audio.subarray(Math.round(from * SAMPLE_RATE), Math.round(to * SAMPLE_RATE)), length = piece.length / SAMPLE_RATE;
    try {
      const words = await run(piece, await encode(piece), "word");
      return wordTimesHold(words, length) ? phrasesFromWords(words, from, length, heard) : [];
    } catch (error) {
      console.warn("[Whisper] A gap could not be listened to again", error);
      return [];
    }
  };
  const phrases: WhisperPhrase[] = [];
  for (const [index, { start, end }] of windows.entries()) {
    const first = await listen(start, end, true, pieces[index]);
    phrases.push(...(await addMissedSpeech(first, start / SAMPLE_RATE, end / SAMPLE_RATE, listenAgain)));
    onProgress((index + 1) / windows.length);
  }
  return phrases;
}

self.onmessage = async (
  event: MessageEvent<{
    requestId: string;
    type: "load" | "transcribe";
    audio?: Float32Array;
    language?: string;
    model?: WhisperModelKey;
    desktop?: boolean;
  }>,
) => {
  const { requestId, type, audio, language } = event.data;
  configureThreads(event.data.desktop === true);
  const modelKey = isWhisperModelKey(event.data.model)
    ? event.data.model
    : DEFAULT_WHISPER_MODEL;
  try {
    const { transcriber, backend } = await loadModel(requestId, modelKey);
    if (type === "load") {
      post(requestId, { type: "ready", model: modelKey, backend });
      return;
    }
    if (!audio?.length) throw new Error("The selected clip has no decodable audio.");

    post(requestId, { type: "transcription-progress", progress: 0.05 });
    const phrases = await transcribe(transcriber, audio, language, (progress) => post(requestId, { type: "transcription-progress", progress }));
    post(requestId, {
      type: "result",
      text: phrases.map((phrase) => phrase.text).join(" "),
      chunks: phrases,
      model: modelKey,
      backend,
    });
  } catch (error) {
    post(requestId, {
      type: "error",
      message: error instanceof Error ? error.message : "Local transcription failed.",
    });
  }
};

export {};
