import type { WhisperModelKey } from "../../workers/whisper-models";

/**
 * Workers for the on-device speech model. Loading the model takes far longer than listening to a short clip, so work on
 * several clips holds on to one worker in between. A worker does one clip at a time: a second clip gets its own.
 */
let idle: { readonly worker: Worker; readonly model: WhisperModelKey } | null = null;
let keepers = 0;

const dropIdle = () => { idle?.worker.terminate(); idle = null; };

/** Keep the loaded model from one clip to the next for as long as `work` runs. */
export async function keepSpeechModel<T>(work: () => Promise<T>): Promise<T> {
  keepers++;
  try { return await work(); } finally { if (--keepers === 0) dropIdle(); }
}

/** Run `work` with a worker for this model. `loaded` tells whether the worker has the model already. After an error or a cancel it is not used again. */
export async function withSpeechWorker<T>(model: WhisperModelKey, work: (worker: Worker, loaded: boolean) => Promise<T>): Promise<T> {
  const ready = idle?.model === model ? idle.worker : null;
  if (ready) idle = null;
  else dropIdle();
  const worker = ready ?? new Worker(new URL("../../workers/whisper-worker.ts", import.meta.url), { type: "module" });
  let done = false;
  try {
    const result = await work(worker, !!ready);
    done = true;
    return result;
  } finally {
    if (done && keepers > 0 && !idle) idle = { worker, model };
    else worker.terminate();
  }
}
