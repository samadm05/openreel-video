import { createStore, useStore, type StoreApi } from "zustand";
import type { MediaItem, Project } from "@openreel/core";
import { backgroundTasks } from "@openreel/core/tasks/task-registry";
import { createFootageNote, mergeFootageNotes, type FootageEntry, type MediaAnalysis } from "@openreel/core/intelligence";
import { hashMediaBlob } from "../services/source-transcripts/media-hash";
import { getMediaAnalysisStorage, type MediaAnalysisStorage } from "../services/media-intelligence/storage";
import type { AnalyzeOptions } from "../services/media-intelligence/analyze";
import { getSourceTranscriptStore } from "./source-transcript-store";

/**
 * What the editor knows about each media item of the open project. Analyses are a cache, not edits: nothing here touches
 * the project or its undo history, and deleting them only costs time.
 */
export type MediaIntelligenceStatus = "none" | "offline" | "analyzing" | "ready" | "error";

export interface MediaIntelligenceEntry {
  readonly status: MediaIntelligenceStatus;
  readonly mediaHash?: string;
  readonly analysis?: MediaAnalysis;
  readonly progress?: number | null;
  readonly message?: string;
  readonly error?: string;
}

export interface MediaIntelligenceDeps {
  readonly storage: MediaAnalysisStorage;
  readonly hash: (blob: Blob) => Promise<string>;
  readonly blobOf: (media: MediaItem) => Promise<Blob | null>;
  readonly analyze: (media: MediaItem, mediaHash: string, options: AnalyzeOptions) => Promise<MediaAnalysis>;
}

export interface NoteInput { readonly start: number; readonly end?: number; readonly text: string; readonly tags?: readonly string[]; readonly origin: "ai" | "user" }

export interface MediaIntelligenceState {
  readonly entries: Record<string, MediaIntelligenceEntry>;
  /** Load a cached analysis if there is one. Never analyzes. */
  refresh: (media: MediaItem) => Promise<MediaIntelligenceEntry>;
  /** Return the analysis, making it first when needed. Runs once however many callers wait for it. */
  analyze: (media: MediaItem, options?: { force?: boolean; signal?: AbortSignal }) => Promise<MediaIntelligenceEntry>;
  addNotes: (media: MediaItem, notes: readonly NoteInput[]) => Promise<MediaAnalysis>;
  removeNote: (media: MediaItem, noteId: string) => Promise<void>;
  remove: (media: MediaItem) => Promise<void>;
}

const isAbort = (error: unknown) => (error as { name?: unknown } | null)?.name === "AbortError";

export function createMediaIntelligenceStore(deps: MediaIntelligenceDeps): StoreApi<MediaIntelligenceState> {
  const running = new Map<string, Promise<MediaIntelligenceEntry>>();
  // Decoding several files at once competes for the same decoder and is slower overall.
  let queue: Promise<unknown> = Promise.resolve();

  return createStore<MediaIntelligenceState>((set, get) => {
    const put = (mediaId: string, entry: MediaIntelligenceEntry) => {
      set((state) => ({ entries: { ...state.entries, [mediaId]: entry } }));
      return entry;
    };
    const refresh = async (media: MediaItem): Promise<MediaIntelligenceEntry> => {
      const current = get().entries[media.id];
      if (current?.status === "analyzing") return current;
      const blob = await deps.blobOf(media);
      if (!blob) return put(media.id, { status: "offline" });
      const mediaHash = await deps.hash(blob);
      if (current?.status === "ready" && current.mediaHash === mediaHash) return current;
      const analysis = await deps.storage.get(mediaHash);
      return put(media.id, analysis ? { status: "ready", mediaHash, analysis } : { status: "none", mediaHash });
    };
    const start = async (media: MediaItem, force: boolean, outer?: AbortSignal): Promise<MediaIntelligenceEntry> => {
      const cached = await refresh(media);
      if (cached.status === "offline" || (cached.status === "ready" && !force)) return cached;
      const mediaHash = cached.mediaHash!;
      const notes = cached.analysis?.notes ?? [];
      put(media.id, { status: "analyzing", mediaHash, progress: null, message: "Waiting", ...(cached.analysis ? { analysis: cached.analysis } : {}) });
      const job = queue.then(() => backgroundTasks.track({ kind: "analysis", source: "footage-analysis", title: `Analyzing ${media.name}` }, async (ctx) => {
        const cancel = () => backgroundTasks.cancel(ctx.id);
        if (outer?.aborted) cancel(); else outer?.addEventListener("abort", cancel, { once: true });
        try {
          return await deps.analyze(media, mediaHash, { signal: ctx.signal, onProgress: (progress, message) => {
            ctx.progress(progress, message);
            put(media.id, { ...get().entries[media.id], status: "analyzing", mediaHash, progress, message });
          } });
        } finally { outer?.removeEventListener("abort", cancel); }
      }));
      queue = job.catch(() => undefined);
      try {
        const analysis = { ...(await job), notes };
        await deps.storage.save(analysis);
        return put(media.id, { status: "ready", mediaHash, analysis });
      } catch (error) {
        if (isAbort(error)) return put(media.id, cached.analysis ? cached : { status: "none", mediaHash });
        return put(media.id, { status: "error", mediaHash, error: error instanceof Error ? error.message : "The footage could not be analyzed.", ...(cached.analysis ? { analysis: cached.analysis } : {}) });
      }
    };
    const requireAnalysis = async (media: MediaItem): Promise<MediaAnalysis> => {
      const entry = await get().analyze(media);
      if (!entry.analysis) throw new Error(entry.error ?? (entry.status === "offline" ? "Reconnect the source media first." : "The footage could not be analyzed."));
      return entry.analysis;
    };
    const update = async (media: MediaItem, analysis: MediaAnalysis) => {
      await deps.storage.save(analysis);
      put(media.id, { status: "ready", mediaHash: analysis.mediaHash, analysis });
      return analysis;
    };

    return {
      entries: {},
      refresh,
      analyze: (media, options = {}) => {
        const active = running.get(media.id);
        if (active) return active;
        const job = start(media, options.force === true, options.signal).finally(() => running.delete(media.id));
        running.set(media.id, job);
        return job;
      },
      addNotes: async (media, notes) => {
        const analysis = await requireAnalysis(media);
        const length = media.type === "image" ? 0 : analysis.duration;
        const added = notes.map((note) => createFootageNote(note, length, `note-${crypto.randomUUID()}`));
        return update(media, { ...analysis, notes: mergeFootageNotes(analysis.notes, added) });
      },
      removeNote: async (media, noteId) => {
        const analysis = get().entries[media.id]?.analysis;
        if (analysis) await update(media, { ...analysis, notes: analysis.notes.filter((note) => note.id !== noteId) });
      },
      remove: async (media) => {
        const hash = get().entries[media.id]?.mediaHash;
        if (hash) await deps.storage.remove(hash);
        put(media.id, { status: "none", ...(hash ? { mediaHash: hash } : {}) });
      },
    };
  });
}

let singleton: StoreApi<MediaIntelligenceState> | null = null;
export function getMediaIntelligenceStore(): StoreApi<MediaIntelligenceState> {
  return (singleton ??= createMediaIntelligenceStore({
    storage: getMediaAnalysisStorage(),
    hash: hashMediaBlob,
    blobOf: async (media) => media.blob ?? (media.fileHandle ? await media.fileHandle.getFile().catch(() => null) : null),
    analyze: async (media, hash, options) => (await import("../services/media-intelligence/analyze")).analyzeMediaItem(media, hash, options),
  }));
}
export const useMediaIntelligence = <T,>(selector: (state: MediaIntelligenceState) => T): T => useStore(getMediaIntelligenceStore(), selector);

/** Everything known about the project's media, in library order, for search and planning. Reads caches; never analyzes. */
export async function loadFootageEntries(project: Pick<Project, "mediaLibrary">, mediaIds?: readonly string[]): Promise<FootageEntry[]> {
  const intelligence = getMediaIntelligenceStore().getState();
  const transcripts = getSourceTranscriptStore().getState();
  const entries: FootageEntry[] = [];
  for (const media of project.mediaLibrary.items) {
    if (mediaIds && !mediaIds.includes(media.id)) continue;
    if (media.type !== "video" && media.type !== "audio" && media.type !== "image") continue;
    const analysis = await intelligence.refresh(media).catch(() => null);
    const transcript = media.type === "image" ? null : await transcripts.refresh(media).catch(() => null);
    entries.push({ mediaId: media.id, mediaName: media.name, mediaType: media.type, duration: media.metadata.duration || 0, analysis: analysis?.analysis ?? null, transcript: transcript?.transcript ?? null });
  }
  return entries;
}
