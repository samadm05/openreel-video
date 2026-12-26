import type { MediaItem, Project } from "@openreel/core";
import type { FootageEntry } from "@openreel/core/intelligence";
import { useProjectStore } from "../../stores/project-store";
import { useSourceMonitorStore } from "../../stores/source-monitor-store";
import { useTimelineStore } from "../../stores/timeline-store";
import { EditingSession } from "../agent/editing-session";
import { makeFirstCuts, makeShorts, prepareFootage, type CutFindings, type CutFinish, type FirstCutRequest, type MadeCut, type MadeShort, type PrepareOptions, type ShortsRequest } from "./first-cut-service";
import { framePeople } from "./people-framing";
import { measureLevels } from "./sound-levels";

/**
 * The Create panel's commands. Looking at footage can take minutes, so that happens first and touches nothing; the cut
 * is then planned and applied in one go against the project as it is at that moment, as one undo step.
 */
export interface CreateResult<T extends MadeCut = MadeCut> { readonly projectId: string; readonly cuts: readonly T[]; readonly problems: readonly string[]; /** Shots cropped around a person. */ readonly framedShots: number }
export interface CreateOptions extends PrepareOptions { /** Media that is not footage, such as the brand logo. */ readonly exclude?: readonly string[] }

const openProjectId = () => useProjectStore.getState().project.id;

/** Media a cut can use: videos and pictures that are present, without the ones left out. */
export const footageOf = (project: Pick<Project, "mediaLibrary">, exclude: readonly string[] = []): MediaItem[] =>
  project.mediaLibrary.items.filter((item) => (item.type === "video" || item.type === "image") && !item.isPlaceholder && !exclude.includes(item.id));

async function run<T extends MadeCut>(
  request: CutFinish & { mediaIds?: readonly string[] }, label: string, options: CreateOptions,
  make: (project: Project, entries: FootageEntry[], beats?: readonly number[], found?: CutFindings) => { project: Project; cuts: readonly T[] },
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
  const checkStillOpen = () => {
    options.signal?.throwIfAborted();
    if (openProjectId() !== projectId) throw new Error("Another project was opened, so the cut was not made.");
  };
  checkStillOpen();
  const attempt = (current: Project, found?: CutFindings) => {
    // What went wrong with the footage is usually the reason a cut could not be made from it.
    try { return make(current, entries, beats, found); } catch (error) {
      if (!(error instanceof Error)) throw error;
      throw new Error([error.message, ...problems, ...(silent.length ? [`No speech in ${silent.slice(0, 5).join(", ")}${silent.length > 5 ? ` and ${silent.length - 5} more` : ""}.`] : [])].join(" "));
    }
  };
  // The first pass only tells which moments are used; the second builds them with the crops and levels found for them.
  const draft = attempt(useProjectStore.getState().getFullProject());
  const people = await framePeople(project, request, draft.cuts, options);
  const levels = await measureLevels(project, request, draft.cuts, options);
  checkStillOpen();
  const session = new EditingSession(options.signal);
  const transaction = session.beginTransaction();
  const result = attempt(session.getProject(), { framing: people.framing, levels });
  session.replaceDraft(result.project, { rich: true });
  await session.commitTransaction(transaction, label);
  // Show the cut from its start, not the raw clip that was open in the Source monitor.
  useSourceMonitorStore.getState().setTab("program");
  const timeline = useTimelineStore.getState();
  timeline.clearLoopRange();
  timeline.seekTo(0);
  return { projectId, cuts: result.cuts, problems: people.problem ? [...problems, people.problem] : problems, framedShots: people.framed };
}

export const createFirstCuts = (request: FirstCutRequest, options: CreateOptions = {}): Promise<CreateResult> =>
  run(request, request.variants > 1 ? "First cuts" : "First cut", options, (project, entries, beats, found) => makeFirstCuts(project, entries, request, beats, found));

export const createShorts = (request: ShortsRequest, options: CreateOptions = {}): Promise<CreateResult<MadeShort>> =>
  run(request, "Shorts", options, (project, entries, _beats, found) => { const made = makeShorts(project, entries, request, found); return { project: made.project, cuts: made.shorts }; });
