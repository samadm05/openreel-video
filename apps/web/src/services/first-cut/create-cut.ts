import type { MediaItem, Project } from "@openreel/core";
import type { FootageEntry } from "@openreel/core/intelligence";
import { useProjectStore } from "../../stores/project-store";
import { useSourceMonitorStore } from "../../stores/source-monitor-store";
import { useTimelineStore } from "../../stores/timeline-store";
import { EditingSession } from "../agent/editing-session";
import { makeFirstCuts, makeShorts, prepareFootage, type FirstCutRequest, type MadeCut, type MadeShort, type PrepareOptions, type ShortsRequest } from "./first-cut-service";

/**
 * The Create panel's commands. Looking at footage can take minutes, so that happens first and touches nothing; the cut
 * is then planned and applied in one go against the project as it is at that moment, as one undo step.
 */
export interface CreateResult<T extends MadeCut = MadeCut> { readonly projectId: string; readonly cuts: readonly T[]; readonly problems: readonly string[] }
export interface CreateOptions extends PrepareOptions { /** Media that is not footage, such as the brand logo. */ readonly exclude?: readonly string[] }

const openProjectId = () => useProjectStore.getState().project.id;

/** Media a cut can use: videos and pictures that are present, without the ones left out. */
export const footageOf = (project: Pick<Project, "mediaLibrary">, exclude: readonly string[] = []): MediaItem[] =>
  project.mediaLibrary.items.filter((item) => (item.type === "video" || item.type === "image") && !item.isPlaceholder && !exclude.includes(item.id));

async function run<T extends MadeCut>(
  request: { mediaIds?: readonly string[]; musicMediaId?: string }, label: string, options: CreateOptions,
  make: (project: Project, entries: FootageEntry[], beats?: readonly number[]) => { project: Project; cuts: readonly T[] },
): Promise<CreateResult<T>> {
  const projectId = openProjectId();
  const project = useProjectStore.getState().getFullProject();
  const mediaIds = request.mediaIds ?? footageOf(project, options.exclude).map((m) => m.id);
  const { entries, problems, silent } = await prepareFootage(project, mediaIds, options);
  let beats: readonly number[] | undefined;
  const music = request.musicMediaId ? project.mediaLibrary.items.find((m) => m.id === request.musicMediaId) : undefined;
  if (music) {
    options.onProgress?.(1, "Finding the beat of the music");
    const { analyzeBeats } = await import("../media-intelligence/beats");
    const found = await analyzeBeats(music).catch(() => null);
    if (found && found.confidence >= 0.3) beats = found.beats;
  }
  options.signal?.throwIfAborted();
  if (openProjectId() !== projectId) throw new Error("Another project was opened, so the cut was not made.");
  const session = new EditingSession(options.signal);
  const transaction = session.beginTransaction();
  let result: ReturnType<typeof make>;
  // What went wrong with the footage is usually the reason a cut could not be made from it.
  try { result = make(session.getProject(), entries, beats); } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new Error([error.message, ...problems, ...(silent.length ? [`No sound to transcribe in ${silent.slice(0, 5).join(", ")}${silent.length > 5 ? ` and ${silent.length - 5} more` : ""}.`] : [])].join(" "));
  }
  session.replaceDraft(result.project, { rich: true });
  await session.commitTransaction(transaction, label);
  // Show the cut from its start, not the raw clip that was open in the Source monitor.
  useSourceMonitorStore.getState().setTab("program");
  const timeline = useTimelineStore.getState();
  timeline.clearLoopRange();
  timeline.seekTo(0);
  return { projectId, cuts: result.cuts, problems };
}

export const createFirstCuts = (request: FirstCutRequest, options: CreateOptions = {}): Promise<CreateResult> =>
  run(request, request.variants > 1 ? "First cuts" : "First cut", options, (project, entries, beats) => makeFirstCuts(project, entries, request, beats));

export const createShorts = (request: ShortsRequest, options: CreateOptions = {}): Promise<CreateResult<MadeShort>> =>
  run(request, "Shorts", options, (project, entries) => { const made = makeShorts(project, entries, request); return { project: made.project, cuts: made.shorts }; });
