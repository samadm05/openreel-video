import {
  buildFirstCut, footageTerms, openSequence, planFirstCut, planHighlights, scoreSpeech, VAGUE,
  type CutFraming, type CutLevels, type FirstCutApproach, type FirstCutBuildOptions, type FirstCutLook, type FirstCutPacing, type FirstCutPlan, type FirstCutSegment, type FirstCutTitle, type FootageEntry,
} from "@openreel/core/intelligence";
import type { TranscriptWord } from "@openreel/core/captions/transcript";
import type { CaptionAnimationStyle, MediaItem, Project } from "@openreel/core";
import { getMediaIntelligenceStore, loadFootageEntries } from "../../stores/media-intelligence-store";
import { getSourceTranscriptStore } from "../../stores/source-transcript-store";
import { keepSpeechModel } from "../source-transcripts/speech-worker";
import type { WhisperModelKey } from "../../workers/whisper-models";

export type CutAspect = "9:16" | "4:5" | "1:1" | "16:9" | "project";
export const CUT_ASPECTS: readonly CutAspect[] = ["9:16", "4:5", "1:1", "16:9", "project"];
const SIZES: Record<Exclude<CutAspect, "project">, { width: number; height: number }> = {
  "9:16": { width: 1080, height: 1920 }, "4:5": { width: 1080, height: 1350 }, "1:1": { width: 1080, height: 1080 }, "16:9": { width: 1920, height: 1080 },
};
export const cutSize = (aspect: CutAspect, project: Project) =>
  aspect === "project" ? { width: project.settings.width, height: project.settings.height } : SIZES[aspect];

/** `phrases` shows whole phrases with the key words in the accent colour. */
export interface CutCaptions { readonly animationStyle: CaptionAnimationStyle; readonly maxWords: number; readonly removeFillers: boolean; readonly phrases?: boolean }
export const DEFAULT_CUT_CAPTIONS: CutCaptions = { animationStyle: "word-highlight", maxWords: 4, removeFillers: true };
const PHRASE_CAPTIONS: CutCaptions = { animationStyle: "none", maxWords: 8, removeFillers: true, phrases: true };
/** What was not chosen follows the cut: a voice-over is read in still phrases, everything else word by word. */
const captionsFor = (chosen: Partial<CutCaptions>, approach: FirstCutPlan["approach"]): CutCaptions =>
  ({ ...(approach === "voiceover" && (chosen.animationStyle ?? "none") === "none" ? PHRASE_CAPTIONS : DEFAULT_CUT_CAPTIONS), ...chosen });

/** What was measured in the moments a cut uses: where to crop them, and how loud they are. */
export interface CutFindings { readonly framing?: CutFraming; readonly levels?: CutLevels }

/** How a cut looks, whoever planned it. */
export interface CutFinish {
  readonly aspect: CutAspect;
  /** Null for none. What is left out follows the kind of cut. */
  readonly captions: Partial<CutCaptions> | null;
  readonly look?: Partial<FirstCutLook>;
  readonly musicMediaId?: string;
  readonly musicVolume?: number;
  readonly logoMediaId?: string;
  readonly fitMode?: "cover" | "contain";
  /** Crop around people instead of the centre when the frame has another shape. On unless turned off. */
  readonly followPeople?: boolean;
}

/** Whether a cut with this finish has to look for people before it is built. */
export const wantsPeople = (finish: CutFinish): boolean => finish.followPeople !== false && finish.fitMode !== "contain";

export interface FirstCutRequest extends CutFinish {
  readonly name: string;
  readonly goal: string;
  readonly targetDuration: number;
  readonly pacing: FirstCutPacing;
  readonly approach: FirstCutApproach;
  readonly hookTexts?: readonly string[];
  readonly ctaText?: string;
  readonly mediaIds?: readonly string[];
  /** Alternatives with different openings, each in its own sequence. */
  readonly variants: number;
}

export interface MadeCut {
  readonly sequenceId: string;
  readonly sequenceName: string;
  readonly duration: number;
  readonly captionCount: number;
  readonly approach: FirstCutPlan["approach"];
  readonly segments: readonly FirstCutSegment[];
  readonly titles: readonly FirstCutTitle[];
  readonly notices: readonly string[];
}
export interface CutsResult { readonly project: Project; readonly cuts: readonly MadeCut[] }

export interface PrepareOptions { readonly signal?: AbortSignal; readonly onProgress?: (fraction: number, message: string) => void; readonly transcribe?: boolean; readonly speechModel?: WhisperModelKey }

const findMedia = (project: Project, id: string): MediaItem => {
  const media = project.mediaLibrary.items.find((item) => item.id === id);
  if (!media) throw new Error("A chosen media item is no longer in the project.");
  return media;
};
const stopIfAborted = (signal?: AbortSignal) => { if (signal?.aborted) throw new DOMException("Cancelled.", "AbortError"); };

/** The footage a cut may use. `silent` names the clips in which nobody speaks. */
export interface PreparedFootage { readonly entries: FootageEntry[]; readonly problems: string[]; readonly silent: string[] }

/**
 * Look at (and optionally transcribe) the footage a cut may use. Results come from the cache when there are any.
 * One unreadable file does not stop the rest: it is left out and named in `problems`.
 */
export const prepareFootage = (project: Project, mediaIds: readonly string[] | undefined, options: PrepareOptions = {}): Promise<PreparedFootage> =>
  keepSpeechModel(() => lookAtFootage(project, mediaIds, options));

async function lookAtFootage(project: Project, mediaIds: readonly string[] | undefined, options: PrepareOptions): Promise<PreparedFootage> {
  const items = project.mediaLibrary.items.filter((item) => (item.type === "video" || item.type === "image") && !item.isPlaceholder && (!mediaIds || mediaIds.includes(item.id)));
  if (!items.length) throw new Error("Add at least one video or image to the project first.");
  const problems: string[] = [], usable: string[] = [], silent: string[] = [];
  const store = getMediaIntelligenceStore();
  for (const [index, media] of items.entries()) {
    stopIfAborted(options.signal);
    const report = (part: number, message: string) => options.onProgress?.((index + part) / items.length, `${media.name}: ${message}`);
    report(0, "looking at the footage");
    const unsubscribe = store.subscribe((state) => { const e = state.entries[media.id]; if (e?.status === "analyzing") report((e.progress ?? 0) * (options.transcribe ? 0.4 : 0.98), (e.message ?? "analyzing").toLowerCase()); });
    const analyzed = await store.getState().analyze(media, { signal: options.signal }).finally(unsubscribe);
    stopIfAborted(options.signal);
    if (!analyzed.analysis) { problems.push(`${media.name}: ${analyzed.error ?? "the file is not available"}`); continue; }
    usable.push(media.id);
    if (options.transcribe && media.type === "video") {
      if (!analyzed.analysis.audio?.activity.length) { silent.push(media.name); continue; }
      const transcripts = getSourceTranscriptStore();
      const known = await transcripts.getState().refresh(media);
      if (known.status === "ready") continue;
      if (known.noSpeech) { silent.push(media.name); continue; }
      const stop = transcripts.subscribe((state) => { const e = state.entries[media.id]; if (e?.status === "transcribing") report(0.4 + 0.58 * (e.progress ?? 0), e.message ?? "listening for speech"); });
      const done = await transcribeCancellable(media, options.signal, options.speechModel).finally(stop);
      if (done.noSpeech) silent.push(media.name);
      else if (done.status === "error" && done.error) problems.push(`${media.name}: ${done.error}`);
    }
  }
  if (!usable.length) throw new Error(problems[0] ?? "None of the footage could be read.");
  options.onProgress?.(1, "Footage ready");
  return { entries: await loadFootageEntries(project, usable), problems, silent };
}

/** Transcribe a source on this device, stopping the background task when the caller gives up. */
export async function transcribeCancellable(media: MediaItem, signal?: AbortSignal, model?: WhisperModelKey) {
  const { backgroundTasks } = await import("@openreel/core/tasks/task-registry");
  const job = getSourceTranscriptStore().getState().transcribe(media, model);
  if (!signal) return job;
  const cancel = () => { for (const task of backgroundTasks.getSnapshot()) if (task.kind === "transcription" && task.can.cancel && task.title === `Transcribing ${media.name}`) backgroundTasks.cancel(task.id); };
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  try { return await job; } finally { signal.removeEventListener("abort", cancel); stopIfAborted(signal); }
}

const wordsOf = (entries: readonly FootageEntry[]): Map<string, readonly TranscriptWord[]> =>
  new Map(entries.flatMap((entry) => (entry.transcript ? [[entry.mediaId, entry.transcript.words] as const] : [])));

function finishOptions(project: Project, finish: CutFinish, name: string, words: FirstCutBuildOptions["words"], plan: FirstCutPlan, found: CutFindings = {}, goal = ""): FirstCutBuildOptions {
  const music = finish.musicMediaId ? findMedia(project, finish.musicMediaId) : null;
  if (finish.logoMediaId && findMedia(project, finish.logoMediaId).type !== "image") throw new Error("The logo must be an image.");
  const { phrases, ...captions } = captionsFor(finish.captions ?? {}, plan.approach);
  return {
    name, settings: cutSize(finish.aspect, project), words,
    captions: finish.captions && { ...captions, ...(phrases ? { phrases: { terms: new Set(footageTerms(goal).filter((term) => !VAGUE.has(term))) } } : {}) },
    ...(finish.look ? { look: finish.look } : {}),
    ...(finish.fitMode ? { fitMode: finish.fitMode } : {}),
    ...found,
    music: music ? { mediaId: music.id, duration: music.metadata.duration, ...(finish.musicVolume !== undefined ? { volume: finish.musicVolume } : {}) } : null,
    logo: finish.logoMediaId ? { mediaId: finish.logoMediaId } : null,
  };
}

const made = (built: ReturnType<typeof buildFirstCut>, plan: FirstCutPlan): MadeCut => ({
  sequenceId: built.sequenceId, sequenceName: built.sequenceName, duration: built.project.timeline.duration,
  captionCount: built.captionCount, approach: plan.approach, segments: plan.segments, titles: plan.titles, notices: plan.notices,
});

/** Plan and build one cut, or several with different openings. Pure apart from generated ids, so it can run twice: once to learn which moments are used, and again with the framing found for them. */
export function makeFirstCuts(project: Project, entries: readonly FootageEntry[], request: FirstCutRequest, beats?: readonly number[], found?: CutFindings): CutsResult {
  const count = Math.min(6, Math.max(1, Math.round(request.variants)));
  const words = wordsOf(entries);
  const music = request.musicMediaId ? findMedia(project, request.musicMediaId) : null;
  let current = project;
  const cuts: MadeCut[] = [];
  for (let variant = 0; variant < count; variant++) {
    const hooks = request.hookTexts?.filter((text) => text.trim()) ?? [];
    const plan = planFirstCut(entries, {
      goal: request.goal, targetDuration: request.targetDuration, pacing: request.pacing, approach: request.approach, variant,
      ...(hooks.length ? { hookText: hooks[variant % hooks.length] } : {}),
      ...(request.ctaText ? { ctaText: request.ctaText } : {}),
      ...(music ? { music: { mediaId: music.id, duration: music.metadata.duration, ...(beats?.length ? { beats } : {}) } } : {}),
    });
    const built = buildFirstCut(current, plan, finishOptions(current, request, count > 1 ? `${request.name} ${variant + 1}` : request.name, words, plan, found, request.goal));
    current = built.project;
    cuts.push(made(built, plan));
  }
  return { project: openSequence(current, cuts[0].sequenceId), cuts };
}

export interface ShortsRequest extends CutFinish { readonly count: number; readonly minDuration: number; readonly maxDuration: number; readonly goal?: string; readonly mediaIds?: readonly string[] }
export interface MadeShort extends MadeCut { readonly title: string; readonly reasons: readonly string[]; readonly mediaId: string; readonly sourceStart: number; readonly sourceEnd: number }

/** Turn the strongest self-contained passages of long recordings into separate, independently editable sequences. */
export function makeShorts(project: Project, entries: readonly FootageEntry[], request: ShortsRequest, found?: CutFindings): { project: Project; shorts: readonly MadeShort[] } {
  const sources = entries.flatMap((e) => (e.mediaType === "video" && e.transcript?.words.length ? [{ mediaId: e.mediaId, transcript: e.transcript }] : []));
  if (!sources.length) throw new Error("Shorts are picked from what is said, so the footage needs a transcript first.");
  const picks = planHighlights(sources, { count: Math.min(12, Math.max(1, Math.round(request.count))), minDuration: request.minDuration, maxDuration: request.maxDuration, ...(request.goal ? { goal: request.goal } : {}) });
  if (!picks.length) throw new Error(`No passage of ${request.minDuration}–${request.maxDuration} s stands on its own. Try a shorter minimum length.`);
  const words = wordsOf(entries);
  let current = project;
  const shorts: MadeShort[] = [];
  for (const pick of picks) {
    const ranges = pick.segments.flatMap((segment) => segment.ranges);
    const plan = planFromRanges(project, ranges.map((range) => ({ mediaId: pick.mediaId, start: range.start, end: range.end, reason: pick.title })), [], BREATH);
    const built = buildFirstCut(current, plan, finishOptions(current, request, pick.title, words, plan, found, request.goal));
    current = built.project;
    shorts.push({ ...made(built, plan), title: pick.title, reasons: pick.reasons, mediaId: pick.mediaId, sourceStart: pick.start, sourceEnd: pick.end });
  }
  return { project: openSequence(current, shorts[0].sequenceId), shorts };
}

export interface CutRange { readonly mediaId: string; readonly start: number; readonly end: number; readonly keepAudio?: boolean; readonly overlayAt?: number; readonly reason?: string }
export interface CutTitle { readonly text: string; readonly at: number; readonly duration: number; readonly kind?: "hook" | "cta" }

/** Room left around a spoken range, so a word is not clipped at the cut. */
const BREATH = 0.04;

/**
 * A plan from explicit source ranges: played one after another, with optional cutaways placed over them. Ranges are used
 * exactly as given unless `breath` asks for room around them, which only suits ranges measured from words: around a
 * shot it would show a frame of the neighbouring one.
 */
export function planFromRanges(project: Project, ranges: readonly CutRange[], titles: readonly CutTitle[], breath = 0): FirstCutPlan {
  const media = new Map(project.mediaLibrary.items.map((item) => [item.id, item]));
  const segments: FirstCutSegment[] = [];
  let at = 0;
  for (const [index, range] of ranges.entries()) {
    const item = media.get(range.mediaId);
    if (!item || (item.type !== "video" && item.type !== "image")) throw new Error(`Range ${index + 1}: mediaId must be a video or image from list_media.`);
    if (!(range.end > range.start)) throw new Error(`Range ${index + 1}: end must be after start.`);
    const length = item.type === "video" ? item.metadata.duration : Infinity;
    if (range.start >= length || range.end > length + 0.1) throw new Error(`Range ${index + 1} ends after ${item.name} (${length.toFixed(2)} s).`);
    const overlay = range.overlayAt !== undefined;
    const spoken = !overlay && item.type === "video" && range.keepAudio !== false;
    const sourceStart = item.type === "image" ? 0 : Math.max(0, range.start - (spoken ? breath : 0));
    const sourceEnd = item.type === "image" ? range.end - range.start : Math.min(length, range.end + (spoken ? breath : 0));
    const duration = sourceEnd - sourceStart;
    segments.push({
      mediaId: item.id, mediaType: item.type, sourceStart, sourceEnd, start: overlay ? range.overlayAt! : at, duration,
      role: overlay ? "broll" : at === 0 ? "hook" : "body", layer: overlay ? "overlay" : "main", keepAudio: overlay ? range.keepAudio === true : item.type === "video" && range.keepAudio !== false,
      reason: range.reason ?? "Chosen range",
    });
    if (!overlay) at += duration;
  }
  if (!(at > 0)) throw new Error("Give at least one range that is not an overlay.");
  const late = segments.find((s) => s.layer === "overlay" && s.start + s.duration > at + 0.05);
  if (late) throw new Error(`An overlay runs past the end of the cut (${at.toFixed(2)} s).`);
  for (const title of titles) if (title.at >= at) throw new Error(`The title "${title.text.slice(0, 40)}" starts after the end of the cut (${at.toFixed(2)} s).`);
  return {
    approach: segments.some((s) => s.layer === "main" && s.keepAudio) ? "talking" : "montage", duration: at, segments, notices: [],
    titles: titles.map((title) => ({ kind: title.kind ?? "hook", text: title.text, start: title.at, duration: Math.min(title.duration, at - title.at) })),
  };
}

/** Build a sequence from explicit ranges. */
export function makeCutFromRanges(project: Project, entries: readonly FootageEntry[], ranges: readonly CutRange[], titles: readonly CutTitle[], finish: CutFinish & { name: string }, found?: CutFindings): CutsResult {
  const plan = planFromRanges(project, ranges, titles);
  const built = buildFirstCut(project, plan, finishOptions(project, finish, finish.name, wordsOf(entries), plan, found));
  return { project: built.project, cuts: [made(built, plan)] };
}

/** The strongest lines of the footage, as suggestions for an opening title. */
export function suggestHooks(entries: readonly FootageEntry[], goal: string, limit = 4): string[] {
  return entries.flatMap((e) => (e.transcript ? scoreSpeech(e.mediaId, e.transcript, { goal }) : []))
    .filter((s) => !s.retake && s.text.length <= 90 && s.hook > 0.3).sort((a, b) => b.hook + b.relevance - a.hook - a.relevance).slice(0, limit).map((s) => s.text);
}
