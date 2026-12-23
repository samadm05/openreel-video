import type { TimeRange } from "../captions/transcript";

/**
 * Media intelligence: what the editor knows about a source file after looking at it on this device.
 * All times are SOURCE seconds, so results stay valid however the media is cut on the timeline.
 * Bump the version when a metric or threshold changes, so cached results are recomputed.
 */
export const MEDIA_ANALYSIS_VERSION = 1;

/** Per-frame picture measurements. Every value is 0..1. */
export interface FrameMetrics {
  readonly luma: number;
  readonly contrast: number;
  readonly saturation: number;
  /** Fine detail relative to local contrast. Comparable between frames of one file, not between files. */
  readonly sharpness: number;
  /** Fraction of the picture that is crushed to black / clipped to white. */
  readonly shadows: number;
  readonly highlights: number;
}

export interface FrameSample extends FrameMetrics {
  readonly time: number;
  /** Mean picture change since the previous sample, per second of source time. */
  readonly motion: number;
}

export type ShotIssue = "dark" | "overexposed" | "soft" | "flat" | "black";

/** One continuous camera take inside a source file. */
export interface ShotAnalysis {
  readonly start: number;
  readonly end: number;
  /** The best looking sampled moment: a good thumbnail or still. */
  readonly keyTime: number;
  readonly luma: number;
  readonly saturation: number;
  readonly sharpness: number;
  readonly motion: number;
  readonly motionLevel: "still" | "gentle" | "active";
  /** 0..1 estimate of technical picture quality. A heuristic, not a judgement of the content. */
  readonly quality: number;
  readonly issues: readonly ShotIssue[];
}

export interface AudioAnalysis {
  /** Loudest and typical level, dBFS (RMS over 50 ms windows). */
  readonly peakDb: number;
  readonly typicalDb: number;
  readonly noiseFloorDb: number;
  /** Level that separated activity from silence. */
  readonly thresholdDb: number;
  /** Sound well above the noise floor: usually speech, but also any other foreground sound. */
  readonly activity: readonly TimeRange[];
  readonly silences: readonly TimeRange[];
  /** The level barely varies (music bed, hum, tone, room tone), so activity is not a sign of speech. */
  readonly steady: boolean;
}

/** A description of a source range. Written by an AI model that saw the frames, or by the user. */
export interface FootageNote {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly tags: readonly string[];
  readonly origin: "ai" | "user";
  readonly createdAt: number;
}

export interface MediaAnalysis {
  readonly version: number;
  readonly mediaHash: string;
  readonly mediaType: "video" | "audio" | "image";
  readonly duration: number;
  readonly createdAt: number;
  readonly shots: readonly ShotAnalysis[];
  readonly audio: AudioAnalysis | null;
  readonly notes: readonly FootageNote[];
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isRange = (value: unknown): value is TimeRange => {
  const range = value as TimeRange;
  return !!range && finite(range.start) && finite(range.end) && range.start >= 0 && range.end >= range.start;
};
const isShot = (value: unknown): value is ShotAnalysis => {
  const shot = value as ShotAnalysis;
  return isRange(shot) && [shot.keyTime, shot.luma, shot.saturation, shot.sharpness, shot.motion, shot.quality].every(finite) &&
    ["still", "gentle", "active"].includes(shot.motionLevel) && Array.isArray(shot.issues) && shot.issues.every((issue) => typeof issue === "string");
};
const isAudio = (value: unknown): value is AudioAnalysis => {
  const audio = value as AudioAnalysis;
  return !!audio && [audio.peakDb, audio.typicalDb, audio.noiseFloorDb, audio.thresholdDb].every(finite) &&
    typeof audio.steady === "boolean" && Array.isArray(audio.activity) && audio.activity.every(isRange) &&
    Array.isArray(audio.silences) && audio.silences.every(isRange);
};
const isNote = (value: unknown): value is FootageNote => {
  const note = value as FootageNote;
  return isRange(note) && typeof note.id === "string" && typeof note.text === "string" && Array.isArray(note.tags) &&
    note.tags.every((tag) => typeof tag === "string") && (note.origin === "ai" || note.origin === "user") && finite(note.createdAt);
};

/** Validate what came back from storage. Anything unexpected (older version, damaged record) reads as "not analysed". */
export function parseMediaAnalysis(value: unknown): MediaAnalysis | null {
  const record = value as MediaAnalysis;
  if (!record || typeof record !== "object" || record.version !== MEDIA_ANALYSIS_VERSION) return null;
  if (typeof record.mediaHash !== "string" || !["video", "audio", "image"].includes(record.mediaType)) return null;
  if (!finite(record.duration) || !finite(record.createdAt)) return null;
  if (!Array.isArray(record.shots) || !record.shots.every(isShot)) return null;
  if (record.audio !== null && !isAudio(record.audio)) return null;
  if (!Array.isArray(record.notes) || !record.notes.every(isNote)) return null;
  return record;
}

export const NOTE_TEXT_LIMIT = 400;
export const NOTES_PER_MEDIA_LIMIT = 200;

/** Build a safe note from model or user input: bounded text, tags and times inside the media. */
export function createFootageNote(
  input: { start: number; end?: number; text: string; tags?: readonly string[]; origin: "ai" | "user" },
  duration: number,
  id: string,
  now = Date.now(),
): FootageNote {
  const text = input.text.replace(/\s+/g, " ").trim().slice(0, NOTE_TEXT_LIMIT);
  if (!text) throw new Error("A footage note needs a description.");
  const limit = duration > 0 ? duration : 0;
  if (!finite(input.start) || input.start < 0 || (limit > 0 && input.start > limit)) throw new Error("The note starts outside the media.");
  const end = input.end ?? input.start;
  if (!finite(end) || end < input.start) throw new Error("A note must end after it starts.");
  const tags = [...new Set((input.tags ?? []).map((tag) => tag.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 40)).filter(Boolean))].slice(0, 12);
  return { id, start: input.start, end: limit > 0 ? Math.min(limit, end) : end, text, tags, origin: input.origin, createdAt: now };
}

/** Replace a media's notes over the ranges the new notes cover, keeping the rest. User notes are never dropped by AI ones. */
export function mergeFootageNotes(current: readonly FootageNote[], added: readonly FootageNote[]): FootageNote[] {
  const overlaps = (a: FootageNote, b: FootageNote) => a.start <= b.end && b.start <= a.end;
  const kept = current.filter((note) => !added.some((next) => next.origin === note.origin && next.origin === "ai" && overlaps(note, next)));
  return [...kept, ...added].sort((a, b) => a.start - b.start || a.end - b.end).slice(-NOTES_PER_MEDIA_LIMIT);
}

export { clamp01 };
