import { parseMediaAnalysis, type MediaAnalysis } from "@openreel/core/intelligence";
import { MemoryTranscriptBackend, type TranscriptBackend } from "../source-transcripts/storage";

/**
 * Cache of footage analyses in IndexedDB (`openreel-media-intelligence`), keyed by media content hash and kept out of
 * the project file. It holds measurements and descriptions, never pictures or sound. Records from another analysis
 * version read as missing and are recomputed. Without IndexedDB the cache lasts for the session.
 */
const DB_NAME = "openreel-media-intelligence";
const STORE = "analyses";

let database: Promise<IDBDatabase | null> | null = null;
const open = (): Promise<IDBDatabase | null> => (database ??= new Promise((resolve) => {
  if (typeof indexedDB === "undefined") return resolve(null);
  try {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  } catch { resolve(null); }
}));

async function run<T>(mode: IDBTransactionMode, make: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const db = await open();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const request = make(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(undefined);
    } catch { resolve(undefined); }
  });
}

const indexedDb: TranscriptBackend = {
  get: (key) => run("readonly", (store) => store.get(key)),
  put: async (key, value) => { await run("readwrite", (store) => store.put(value, key)); },
  delete: async (key) => { await run("readwrite", (store) => store.delete(key)); },
};

export class MediaAnalysisStorage {
  private readonly session = new Map<string, MediaAnalysis>();
  constructor(private readonly backend: TranscriptBackend = indexedDb) {}

  async get(mediaHash: string): Promise<MediaAnalysis | null> {
    const stored = parseMediaAnalysis(await this.backend.get(mediaHash).catch(() => undefined));
    return stored?.mediaHash === mediaHash ? stored : this.session.get(mediaHash) ?? null;
  }
  async save(record: MediaAnalysis): Promise<void> {
    this.session.set(record.mediaHash, record);
    await this.backend.put(record.mediaHash, record).catch(() => undefined);
  }
  async remove(mediaHash: string): Promise<void> {
    this.session.delete(mediaHash);
    await this.backend.delete(mediaHash).catch(() => undefined);
  }
}

export const memoryAnalysisStorage = () => new MediaAnalysisStorage(new MemoryTranscriptBackend());
let shared: MediaAnalysisStorage | null = null;
export const getMediaAnalysisStorage = (): MediaAnalysisStorage => (shared ??= new MediaAnalysisStorage());
