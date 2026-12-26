import type { TranscriptWord } from "../captions/transcript";
import type { Project, ProjectSettings } from "../types/project";
import type { CaptionAnimationStyle, Clip, CueSettings, SubtitleStyle, Track, Transform } from "../types/timeline";
import type { TextAnimation, TextClip, TextStyle } from "../text/types";
import { DEFAULT_TEXT_STYLE, DEFAULT_TEXT_TRANSFORM } from "../text/types";
import { DEFAULT_LIVE_DUCKING } from "../audio/live-ducking";
import { activateSequence, createSequence, ensureSequences, listSequences, renameSequence, syncActiveSequence } from "../timeline/sequences";
import { buildCaptions, wordsInClip } from "./caption-build";
import type { FirstCutPlan, FirstCutTitle } from "./first-cut";
import { frameClip, framingKey, type CutFraming } from "./framing";
import { planLevels, type CutLevels } from "./levels";

export interface FirstCutLook {
  /** Colour of the call-to-action button and highlighted caption words. */
  readonly accentColor: string;
  readonly textColor: string;
  readonly fontFamily: string;
}

export const DEFAULT_FIRST_CUT_LOOK: FirstCutLook = { accentColor: "#f5c542", textColor: "#ffffff", fontFamily: "Inter" };
/** The look that goes with phrase captions, unless a brand sets its own. */
export const PHRASE_LOOK: Partial<FirstCutLook> = { accentColor: "#ffe11a", fontFamily: "Montserrat" };

export interface FirstCutBuildOptions {
  readonly name: string;
  readonly settings: Pick<ProjectSettings, "width" | "height"> & Partial<ProjectSettings>;
  readonly look?: Partial<FirstCutLook>;
  /** Source words by media id; needed for captions. */
  readonly words?: ReadonlyMap<string, readonly TranscriptWord[]>;
  readonly captions?: { readonly animationStyle: CaptionAnimationStyle; readonly maxWords: number; readonly removeFillers: boolean; readonly style?: Partial<SubtitleStyle>;
    /** Whole phrases with the key words in the accent colour. `terms` are words to bring out besides names and numbers. */
    readonly phrases?: { readonly terms?: ReadonlySet<string> } } | null;
  readonly music?: { readonly mediaId: string; readonly duration: number; readonly volume?: number } | null;
  /** A brand logo shown in a corner for the whole cut. */
  readonly logo?: { readonly mediaId: string } | null;
  readonly fitMode?: "cover" | "contain";
  /** Where to crop each range, from `planFraming`. Ranges without an entry are centred. */
  readonly framing?: CutFraming;
  /** How loud the spoken ranges and the music are. With it speech gets one loudness and the music follows it. */
  readonly levels?: CutLevels;
  /** Test seam. */
  readonly id?: (kind: string) => string;
}

export interface FirstCutBuildResult {
  readonly project: Project;
  readonly sequenceId: string;
  readonly sequenceName: string;
  readonly clipIds: readonly string[];
  readonly captionCount: number;
}

const newId = (kind: string) => `${kind}-${crypto.randomUUID()}`;
const transformFor = (fitMode: "cover" | "contain"): Transform =>
  ({ position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0, anchor: { x: 0.5, y: 0.5 }, opacity: 1, fitMode });

/** Nothing has been placed on the sequence that is open now. */
export function isActiveSequenceEmpty(project: Project): boolean {
  const { timeline } = project;
  const tracks = new Set(timeline.tracks.map((track) => track.id));
  const overlays = [project.textClips, project.shapeClips, project.svgClips, project.stickerClips] as readonly (readonly { trackId: string }[] | undefined)[];
  return timeline.tracks.every((track) => !track.clips.length) && !timeline.subtitles.length && !timeline.markers.length &&
    !overlays.some((items) => items?.some((item) => tracks.has(item.trackId)));
}

const uniqueName = (project: Project, wanted: string): string => {
  const taken = new Set(listSequences(project).map((sequence) => sequence.name));
  if (!taken.has(wanted)) return wanted;
  for (let n = 2; ; n++) if (!taken.has(`${wanted} ${n}`)) return `${wanted} ${n}`;
};

/** Caption look sized for the frame: social captions are read on a phone, so size follows the short edge. */
export function captionStyleFor(settings: Pick<ProjectSettings, "width" | "height">, look: FirstCutLook): SubtitleStyle {
  const short = Math.min(settings.width, settings.height);
  const vertical = settings.height > settings.width;
  return {
    fontFamily: look.fontFamily,
    fontSize: Math.round(short * (vertical ? 0.062 : 0.052)),
    color: look.textColor,
    backgroundColor: "transparent",
    position: "bottom",
    highlightColor: look.accentColor,
    strokeColor: "#000000",
    strokeWidth: Math.max(2, Math.round(short * 0.006)),
    // Keep captions clear of the buttons and text that social apps lay over the bottom of vertical video.
    safeMargin: vertical ? 0.2 : 0.08,
  };
}

/** Phrases are read at a glance: larger, on a soft shadow, and in vertical video a third up from the bottom. */
export function phraseStyleFor(settings: Pick<ProjectSettings, "width" | "height">, look: FirstCutLook): { style: SubtitleStyle; cueSettings?: CueSettings } {
  const short = Math.min(settings.width, settings.height), vertical = settings.height > settings.width * 1.2;
  const size = (share: number) => Math.round(short * share);
  return {
    style: {
      ...captionStyleFor(settings, look), fontSize: size(vertical ? 0.074 : 0.058), strokeWidth: Math.max(1, size(0.004)), safeMargin: 0.08,
      shadowColor: "rgba(0, 0, 0, 0.9)", shadowBlur: size(0.016), shadowOffsetX: 0, shadowOffsetY: size(0.004),
    },
    ...(vertical ? { cueSettings: { line: 66, snapToLines: false, lineAlign: "center" as const } } : {}),
  };
}

const luminance = (hex: string): number => {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return 0.5;
  const value = parseInt(match[1], 16);
  return (0.2126 * (value >> 16) + 0.7152 * ((value >> 8) & 255) + 0.0722 * (value & 255)) / 255;
};

function titleClip(title: FirstCutTitle, trackId: string, settings: Pick<ProjectSettings, "width" | "height">, look: FirstCutLook, id: string): TextClip {
  const short = Math.min(settings.width, settings.height);
  const cta = title.kind === "cta";
  const fontSize = Math.round(short * (title.text.length > 60 ? 0.058 : cta ? 0.068 : 0.082));
  const style: TextStyle = {
    ...DEFAULT_TEXT_STYLE,
    fontFamily: look.fontFamily,
    fontSize,
    fontWeight: 800,
    color: cta ? (luminance(look.accentColor) > 0.55 ? "#111111" : "#ffffff") : look.textColor,
    lineHeight: 1.15,
    ...(cta
      ? { strokeWidth: 0, backgroundBox: { color: look.accentColor, paddingX: Math.round(fontSize * 0.55), paddingY: Math.round(fontSize * 0.35), radius: Math.round(fontSize * 0.35) } }
      : { strokeColor: "#000000", strokeWidth: Math.max(2, Math.round(fontSize * 0.08)) }),
  };
  const inDuration = Math.min(0.35, title.duration / 4);
  const animation: TextAnimation = { preset: cta ? "pop" : "slide-up", params: {}, inDuration, outDuration: Math.min(0.25, title.duration / 5) };
  return {
    id, trackId, startTime: title.start, duration: title.duration, text: title.text, style, animation, keyframes: [],
    transform: { ...DEFAULT_TEXT_TRANSFORM, position: { x: 0.5, y: cta ? 0.5 : settings.height > settings.width ? 0.22 : 0.2 } },
    metadata: { wrapWidthRatio: 0.84 },
  };
}

const track = (id: string, type: Track["type"], name: string, role: NonNullable<Track["role"]>, clips: Clip[]): Track =>
  ({ id, type, name, role, mode: "standard", clips, transitions: [], locked: false, hidden: false, muted: false, solo: false });

/**
 * Turn a first-cut plan into a sequence of ordinary clips, titles, captions and music. An untouched project is filled
 * in place; otherwise the cut goes into its own new sequence, so existing work is never replaced.
 */
export function buildFirstCut(source: Project, plan: FirstCutPlan, options: FirstCutBuildOptions): FirstCutBuildResult {
  const id = options.id ?? newId;
  const look = { ...DEFAULT_FIRST_CUT_LOOK, ...(options.captions?.phrases ? PHRASE_LOOK : {}), ...options.look };
  const media = new Map(source.mediaLibrary.items.map((item) => [item.id, item]));
  for (const segment of plan.segments) if (!media.has(segment.mediaId)) throw new Error("A clip in the plan is no longer in the project.");

  const reuse = isActiveSequenceEmpty(source);
  let project = source;
  let sequenceId: string;
  let sequenceName = options.name;
  if (reuse) {
    const ready = ensureSequences(source);
    sequenceId = ready.activeSequenceId!;
    sequenceName = listSequences(ready).find((s) => s.id === sequenceId)!.name;
    project = { ...ready, settings: { ...ready.settings, ...options.settings } };
    // A name the editor made up gives way to the cut's own; one the user chose stays.
    if (/^Sequence \d+$/.test(sequenceName)) {
      const renamed = renameSequence(project, sequenceId, uniqueName(ready, options.name));
      if (renamed.ok) { project = renamed.project; sequenceName = listSequences(project).find((s) => s.id === sequenceId)!.name; }
    }
  } else {
    const created = createSequence(source, { name: uniqueName(source, options.name), settings: options.settings });
    if (!created.ok || !created.sequenceId) throw new Error(created.ok ? "The sequence could not be created." : created.message);
    project = created.project;
    sequenceId = created.sequenceId;
    sequenceName = listSequences(project).find((s) => s.id === sequenceId)?.name ?? options.name;
  }

  const { settings } = project;
  const fps = settings.frameRate > 0 ? settings.frameRate : 30;
  const snap = (time: number) => Math.round(time * fps) / fps;
  const fitMode = options.fitMode ?? "cover";
  const ids = { titles: id("track"), logo: id("track"), overlay: id("track"), main: id("track"), music: id("track") };
  const spoken = plan.segments.filter((s) => s.keepAudio && options.words?.get(s.mediaId)?.some((w) => w.start < s.sourceEnd && w.end > s.sourceStart));
  const volumes = options.levels ? planLevels(plan.approach, spoken.map((s) => ({ key: framingKey(s), mediaId: s.mediaId, duration: s.duration })), options.music?.mediaId ?? null, options.levels) : null;
  const clipFor = (segment: FirstCutPlan["segments"][number], trackId: string): Clip | null => {
    const startTime = snap(segment.start);
    let duration = snap(segment.start + segment.duration) - startTime;
    if (duration < 1 / fps - 1e-9) return null;
    const length = media.get(segment.mediaId)!.metadata.duration;
    let inPoint = segment.sourceStart;
    // Frame rounding can ask for a hair more than the file holds: slide the window back, then trim.
    if (segment.mediaType === "video" && length > 0 && inPoint + duration > length) {
      inPoint = Math.max(0, length - duration);
      duration = Math.min(duration, length - inPoint);
    }
    const clip: Clip = {
      id: id("clip"), mediaId: segment.mediaId, trackId, startTime, duration, inPoint, outPoint: inPoint + duration, effects: [], audioEffects: [],
      transform: transformFor(fitMode), volume: segment.keepAudio ? volumes?.voice.get(framingKey(segment)) ?? 1 : 0, keyframes: [],
      ...(plan.approach !== "montage" && segment.keepAudio ? { audioType: "dialogue" as const } : {}),
      metadata: { firstCut: { role: segment.role, reason: segment.reason } },
    };
    return fitMode === "cover" ? frameClip(clip, options.framing?.get(framingKey(segment)), settings) : clip;
  };
  const build = (layer: "main" | "overlay", trackId: string) =>
    plan.segments.filter((s) => s.layer === layer).map((s) => clipFor(s, trackId)).filter((c): c is Clip => c !== null);
  const main = build("main", ids.main);
  const overlay = build("overlay", ids.overlay);
  const end = Math.max(0, ...main.map((c) => c.startTime + c.duration));

  const music: Clip[] = [];
  if (options.music && options.music.duration > 0.1) {
    const volume = options.music.volume ?? volumes?.music ?? (plan.approach === "talking" ? 0.5 : 0.85);
    // In a voice-over the music comes up while nobody speaks, and is no louder than usual under the voice.
    const ducking = plan.approach === "voiceover" ? { ...DEFAULT_LIVE_DUCKING, amountDb: 17, attackMs: 450, releaseMs: 500, holdMs: 950 } : DEFAULT_LIVE_DUCKING;
    for (let at = 0; at < end - 1 / fps; ) {
      const duration = Math.min(options.music.duration, end - at);
      const last = at + duration >= end - 1e-6;
      music.push({
        id: id("clip"), mediaId: options.music.mediaId, trackId: ids.music, startTime: at, duration, inPoint: 0, outPoint: duration,
        effects: [], audioEffects: [], transform: transformFor("contain"), volume, keyframes: [], audioType: "music",
        ...(last ? { fade: { fadeIn: 0, fadeOut: Math.min(1.5, duration / 3) } } : {}),
        ...(plan.approach !== "montage" ? { metadata: { liveDucking: ducking } } : {}),
      });
      at += duration;
    }
  }
  const logo: Clip[] = options.logo && media.has(options.logo.mediaId) ? [{
    id: id("clip"), mediaId: options.logo.mediaId, trackId: ids.logo, startTime: 0, duration: end, inPoint: 0, outPoint: end, effects: [], audioEffects: [],
    transform: { ...transformFor("contain"), scale: { x: 0.16, y: 0.16 }, position: { x: settings.width * 0.38, y: -settings.height * 0.42 } },
    volume: 1, keyframes: [], metadata: { firstCut: { role: "logo", reason: "Brand logo" } },
  }] : [];

  const titles = plan.titles.map((title) => titleClip({ ...title, start: snap(title.start), duration: Math.max(1 / fps, snap(Math.min(end, title.start + title.duration)) - snap(title.start)) }, ids.titles, settings, look, id("text")));
  const captionWords = options.captions ? main.filter((clip) => clip.volume > 0).flatMap((clip) => wordsInClip(clip, options.words?.get(clip.mediaId) ?? [])) : [];
  const phrases = options.captions?.phrases, shape = phrases ? phraseStyleFor(settings, look) : { style: captionStyleFor(settings, look) };
  const subtitles = options.captions && captionWords.length ? buildCaptions(captionWords, {
    idPrefix: id("caption"), maxWords: options.captions.maxWords, animationStyle: options.captions.animationStyle, removeFillers: options.captions.removeFillers,
    ...shape, style: { ...shape.style, ...options.captions.style }, ...(phrases ? { phrases, maxChars: 46 } : {}),
  }) : [];

  // Tracks are listed front to back.
  const tracks: Track[] = [
    ...(titles.length ? [track(ids.titles, "text", "Titles", "general", [])] : []),
    ...(logo.length ? [track(ids.logo, "video", "Logo", "general", logo)] : []),
    ...(overlay.length ? [track(ids.overlay, "video", "Cutaways", "general", overlay)] : []),
    track(ids.main, "video", "Main", "general", main),
    track(ids.music, "audio", "Music", "music", music),
  ];
  const oldTracks = new Set(project.timeline.tracks.map((t) => t.id));
  const next: Project = {
    ...project,
    timeline: { ...project.timeline, tracks, subtitles, markers: [], duration: end },
    textClips: [...(project.textClips ?? []).filter((clip) => !oldTracks.has(clip.trackId)), ...titles],
    modifiedAt: Date.now(),
  };
  return { project: syncActiveSequence(next), sequenceId, sequenceName, clipIds: [...main, ...overlay].map((c) => c.id), captionCount: subtitles.length };
}

/** Open a sequence, or say why it cannot be opened. */
export function openSequence(project: Project, sequenceId: string): Project {
  const result = activateSequence(project, sequenceId);
  if (!result.ok) throw new Error(result.message);
  return result.project;
}
