import { create } from "zustand";
import type { FirstCutApproach } from "@openreel/core/intelligence";
import type { CreateResult } from "../services/first-cut/create-cut";
import type { MadeCut, MadeShort } from "../services/first-cut/first-cut-service";
import { DEFAULT_WHISPER_MODEL, type WhisperModelKey } from "../workers/whisper-models";

/**
 * The Create panel's running job and last result. Kept outside the panel, so progress and results survive switching to
 * another panel. One job runs at a time; a job belongs to the project it was started in.
 */
export type CreateKind = "cut" | "shorts";
export interface CreateJob { readonly kind: CreateKind; readonly projectId: string; readonly progress: number; readonly message: string; readonly controller: AbortController }
export interface CreateOutcome { readonly kind: CreateKind; readonly projectId: string; readonly cuts: readonly (MadeCut & Partial<MadeShort>)[]; readonly problems: readonly string[]; readonly framedShots: number }

export interface CutDraft {
  goal: string; shape: string; seconds: number; pacing: "calm" | "balanced" | "fast"; approach: FirstCutApproach; hooks: string; cta: string | null; variants: number;
  captions: boolean; transcribe: boolean; speechModel: WhisperModelKey; musicMediaId: string | null; useBrand: boolean; followPeople: boolean; leftOut: readonly string[];
}
export interface ShortsDraft { goal: string; shape: string; count: number; min: number; max: number; captions: boolean; speechModel: WhisperModelKey; useBrand: boolean; followPeople: boolean; leftOut: readonly string[] }
export const CUT_DRAFT: CutDraft = { goal: "", shape: "vertical", seconds: 30, pacing: "balanced", approach: "auto", hooks: "", cta: null, variants: 1, captions: true, transcribe: true, speechModel: DEFAULT_WHISPER_MODEL, musicMediaId: null, useBrand: true, followPeople: true, leftOut: [] };
export const SHORTS_DRAFT: ShortsDraft = { goal: "", shape: "vertical", count: 3, min: 20, max: 60, captions: true, speechModel: DEFAULT_WHISPER_MODEL, useBrand: true, followPeople: true, leftOut: [] };

interface CreateState {
  /** What is typed into the panel, for the project it was typed in. */
  draftProjectId: string | null;
  cut: CutDraft;
  shorts: ShortsDraft;
  /** Start with empty forms when another project is open. */
  openProject: (projectId: string) => void;
  editCut: (patch: Partial<CutDraft>) => void;
  editShorts: (patch: Partial<ShortsDraft>) => void;
  job: CreateJob | null;
  outcome: CreateOutcome | null;
  error: { readonly kind: CreateKind; readonly projectId: string; readonly message: string } | null;
  start: (kind: CreateKind, projectId: string, work: (options: { signal: AbortSignal; onProgress: (fraction: number, message: string) => void }) => Promise<CreateResult>) => Promise<CreateOutcome | null>;
  cancel: () => void;
  dismiss: () => void;
}

export const useCreateStore = create<CreateState>()((set, get) => ({
  job: null, outcome: null, error: null, draftProjectId: null, cut: CUT_DRAFT, shorts: SHORTS_DRAFT,
  openProject: (projectId) => { if (get().draftProjectId !== projectId) set({ draftProjectId: projectId, cut: CUT_DRAFT, shorts: SHORTS_DRAFT }); },
  editCut: (patch) => set({ cut: { ...get().cut, ...patch } }),
  editShorts: (patch) => set({ shorts: { ...get().shorts, ...patch } }),
  start: async (kind, projectId, work) => {
    if (get().job) return null;
    const controller = new AbortController();
    const mine = () => get().job?.controller === controller;
    set({ job: { kind, projectId, progress: 0, message: "Starting", controller }, outcome: null, error: null });
    try {
      const result = await work({ signal: controller.signal, onProgress: (progress, message) => { const job = get().job; if (job && mine()) set({ job: { ...job, progress, message } }); } });
      const outcome: CreateOutcome = { kind, projectId: result.projectId, cuts: result.cuts, problems: result.problems, framedShots: result.framedShots };
      if (mine()) set({ outcome });
      return outcome;
    } catch (error) {
      if (mine() && !controller.signal.aborted) set({ error: { kind, projectId, message: error instanceof Error ? error.message : "The cut could not be made." } });
      return null;
    } finally { if (mine()) set({ job: null }); }
  },
  cancel: () => { get().job?.controller.abort(); },
  dismiss: () => set({ outcome: null, error: null }),
}));
