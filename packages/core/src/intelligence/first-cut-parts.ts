import type { Transcript } from "../captions/transcript";
import { activityShare, footageTerms, type FootageEntry } from "./footage-search";
import { scoreSpeech, type SpeechSegment } from "./speech-scoring";
import { clamp01, type ShotAnalysis } from "./types";

/**
 * Automatic first cut: pick, order and trim footage for a brief. It only plans. The plan is turned into ordinary clips,
 * text and captions afterwards, so everything it proposes stays editable, and every choice carries a plain reason.
 */
export type FirstCutPacing = "calm" | "balanced" | "fast";
/**
 * How the cut is built. `talking` stays on the speaker, with cutaways. `voiceover` opens and closes on the speaker and
 * shows the other footage while the voice carries on. `montage` leaves the speech out. `auto` takes what the footage allows.
 */
export type FirstCutApproach = "auto" | "talking" | "voiceover" | "montage";

export interface FirstCutBrief {
  readonly goal: string;
  readonly targetDuration: number;
  readonly pacing: FirstCutPacing;
  readonly approach: FirstCutApproach;
  /** On-screen opening line. Empty means no title. */
  readonly hookText?: string;
  /** On-screen call to action for the last seconds. Empty means none. */
  readonly ctaText?: string;
  readonly music?: { readonly mediaId: string; readonly duration: number; readonly beats?: readonly number[] };
  /** 0 for the best cut; 1, 2, … give alternatives with a different opening. */
  readonly variant?: number;
}

export type FirstCutRole = "hook" | "body" | "closer" | "broll";

export interface FirstCutSegment {
  readonly mediaId: string;
  readonly mediaType: "video" | "image";
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly start: number;
  readonly duration: number;
  readonly role: FirstCutRole;
  readonly layer: "main" | "overlay";
  /** Keep the clip's own sound. Cutaways and scenes under music are silenced instead. */
  readonly keepAudio: boolean;
  readonly reason: string;
}

export interface FirstCutTitle { readonly kind: "hook" | "cta"; readonly text: string; readonly start: number; readonly duration: number }

export interface FirstCutPlan {
  readonly approach: Exclude<FirstCutApproach, "auto">;
  readonly duration: number;
  readonly segments: readonly FirstCutSegment[];
  readonly titles: readonly FirstCutTitle[];
  /** What the plan could not do, in words for the user. */
  readonly notices: readonly string[];
}

export const SHOT_SECONDS: Record<FirstCutPacing, number> = { calm: 4.2, balanced: 2.6, fast: 1.6 };
export const CUTAWAY_AFTER: Record<FirstCutPacing, number> = { calm: 9, balanced: 6, fast: 4 };
export const HEAD = 0.06;
export const TAIL = 0.12;
export const MIN_PIECE = 0.3;

export type Stage = "before" | "during" | "after";
export interface ShotWindow { entry: FootageEntry; order: number; start: number; end: number; score: number; stage: Stage; talking: number; shot: ShotAnalysis | null; matched: string[] }

/** As they come out of `footageTerms`, which shortens words. */
const SHOWS_AFTER = footageTerms("after result finish reveal"), SHOWS_BEFORE = footageTerms("before dirty problem");
export const stageOf = (terms: ReadonlySet<string>): Stage =>
  SHOWS_AFTER.some((term) => terms.has(term)) ? "after" : SHOWS_BEFORE.some((term) => terms.has(term)) ? "before" : "during";

export function describeWindow(entry: FootageEntry, start: number, end: number): { terms: Set<string>; notes: string[] } {
  const notes = (entry.analysis?.notes ?? []).filter((n) => n.start < end && (n.end > start || (n.end === n.start && n.end >= start)));
  const text = [entry.mediaName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "), ...notes.flatMap((n) => [n.text, ...n.tags])].join(" ");
  return { terms: new Set(footageTerms(text)), notes: notes.map((n) => n.text) };
}

/** Usable picture windows of about `length` seconds, a few per long shot, best moments centred where possible. `taken` is not shown again. */
export function shotWindows(entries: readonly FootageEntry[], length: number, goal: ReadonlySet<string>, taken?: ShotWindow): ShotWindow[] {
  const windows: ShotWindow[] = [];
  entries.forEach((entry, order) => {
    if (entry.mediaType === "audio") return;
    const judge = (start: number, end: number, shot: ShotAnalysis | null) => {
      const { terms } = describeWindow(entry, start, end);
      const matched = [...goal].filter((term) => terms.has(term));
      const talking = activityShare(entry.analysis, start, end);
      const relevance = goal.size ? clamp01(matched.length / Math.min(3, goal.size)) : 0;
      const score = 0.5 * (shot?.quality ?? 0.5) + 0.35 * relevance + 0.15 * (shot ? clamp01(shot.motion / 0.25) : 0.2);
      windows.push({ entry, order, start, end, score, stage: stageOf(terms), talking, shot, matched });
    };
    if (entry.mediaType === "image") { if (entry !== taken?.entry) judge(0, length, null); return; }
    const shots = entry.analysis?.shots.length ? entry.analysis.shots : null;
    const free = (shot: ShotAnalysis) => entry === taken?.entry && taken.start < shot.end && taken.end > shot.start
      ? [{ ...shot, end: taken.start }, { ...shot, start: taken.end }] : [shot];
    for (const shot of (shots ?? [{ start: 0, end: entry.duration } as ShotAnalysis]).flatMap(free)) {
      const measured = shots ? shot : null;
      if (measured?.issues.includes("black")) continue;
      // The first and last moments of a take are usually the camera settling.
      const settle = shot.end - shot.start > length + 1 ? 0.25 : 0;
      const from = shot.start + settle, to = shot.end - settle;
      const room = to - from;
      if (room < MIN_PIECE) continue;
      const count = Math.max(1, Math.min(6, Math.floor(room / (length * 1.8))));
      for (let i = 0; i < count; i++) {
        const slot = room / count;
        const wanted = count === 1 && measured ? measured.keyTime - length / 2 : from + slot * i + (slot - length) / 2;
        const start = Math.max(from, Math.min(to - Math.min(length, room), wanted));
        judge(start, Math.min(to, start + length), measured);
      }
    }
  });
  return windows;
}

export const snapToBeat = (time: number, beats: readonly number[] | undefined, window: number): number => {
  if (!beats?.length) return time;
  let best = time, distance = window;
  for (const beat of beats) if (Math.abs(beat - time) < distance) { distance = Math.abs(beat - time); best = beat; }
  return best;
};

export const describe = (window: ShotWindow, role: FirstCutRole): string => {
  const parts = [
    ...(role === "hook" ? ["strong opening picture"] : role === "closer" ? ["finishing picture"] : []),
    ...(window.stage === "before" ? ["shows the before state"] : window.stage === "after" ? ["shows the result"] : []),
    ...(window.matched.length ? ["matches your goal"] : []),
    ...(window.shot ? [window.shot.quality > 0.7 ? "good exposure and detail" : window.shot.motionLevel === "active" ? "has movement" : "usable picture"] : []),
  ];
  const text = parts.join(", ") || "adds variety";
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Seconds a closing picture may fill after the last words. */
export const CLOSING_SHOT = { min: 1, max: 4 };
export const STAGE_RANK: Record<Stage, number> = { before: 0, during: 1, after: 2 };
export const hasStory = (windows: readonly ShotWindow[]) => windows.some((w) => w.stage === "before") && windows.some((w) => w.stage === "after");
/** Footage order, except that a before/after story runs from the problem to the result. */
export const storyOrder = (staged: boolean) => (a: ShotWindow, b: ShotWindow) => (staged ? STAGE_RANK[a.stage] - STAGE_RANK[b.stage] : 0) || a.order - b.order || a.start - b.start;

/** Up to this many seconds, a cut asks the viewer to act once, at the end. In a longer one the speaker's own order stands. */
export const ONE_INVITATION = 90;
/** What is said right after the invitation ("we'll help you out") may stay behind it, up to this many seconds. */
export const AFTER_INVITATION = 5;

/** The line a short cut should end on: the invitation that says the most. */
export function closingLine(lines: readonly SpeechSegment[], seconds: number): SpeechSegment | null {
  if (seconds > ONE_INVITATION) return null;
  const weight = (s: SpeechSegment) => s.value + 0.01 * Math.min(10, new Set(footageTerms(s.text)).size);
  return lines.filter((s) => s.invites && s.spoken <= Math.max(6, seconds * 0.4))
    .reduce<SpeechSegment | null>((best, s) => (best && weight(best) > weight(s) + 1e-9 ? best : s), null);
}

export function chooseSentences(all: readonly SpeechSegment[], budget: number, fixed: readonly SpeechSegment[]): SpeechSegment[] {
  const chosen = new Set(fixed);
  let left = budget - fixed.reduce((sum, s) => sum + s.spoken, 0);
  const candidates = all.filter((s) => !chosen.has(s));
  const before = new Map(all.flatMap((s, i) => (all[i - 1]?.mediaId === s.mediaId ? [[s, all[i - 1]] as const] : [])));
  const place = new Map(all.map((s, i) => [s, i]));
  for (;;) {
    let best: SpeechSegment | null = null, bestScore = 0;
    for (const segment of candidates) {
      if (chosen.has(segment) || segment.spoken + HEAD + TAIL > left + 0.35) continue;
      const lead = segment.continues ? before.get(segment) : undefined;
      if (lead && !chosen.has(lead)) continue;
      // Takes that were left out do not count as lines in between.
      const neighbour = [...chosen].some((c) => c.mediaId === segment.mediaId && Math.abs(place.get(c)! - place.get(segment)!) === 1);
      // Following the thread of what was already picked reads better than isolated strong lines.
      const score = segment.value + (neighbour ? 0.18 : 0);
      if (score > bestScore + 1e-9) { best = segment; bestScore = score; }
    }
    if (!best || bestScore < 0.2) break;
    chosen.add(best);
    left -= best.spoken + HEAD + TAIL;
  }
  return [...chosen];
}

/** What is said in the footage, and which of it belongs in the cut. */
export interface ReadSpeech {
  /** Position of every file in the footage. */
  readonly order: ReadonlyMap<string, number>;
  readonly spoken: readonly FootageEntry[];
  readonly all: readonly SpeechSegment[];
  readonly lines: readonly SpeechSegment[];
  /** Files in which someone only says something in passing: they serve as pictures. */
  readonly passing: ReadonlySet<string>;
  /** Files that show the speaker. */
  readonly speakers: ReadonlySet<string>;
  /** Lines that may be used. An invitation counts only as the ending. */
  readonly usable: readonly SpeechSegment[];
  readonly ending: SpeechSegment | null;
  /** Lines to open on, the strongest first. */
  readonly openers: readonly SpeechSegment[];
}

export function readSpeech(entries: readonly FootageEntry[], brief: FirstCutBrief): ReadSpeech {
  const order = new Map(entries.map((entry, index) => [entry.mediaId, index]));
  const spoken = entries.filter((e) => e.mediaType === "video" && e.transcript?.words.length);
  const all = spoken.flatMap((e) => scoreSpeech(e.mediaId, e.transcript as Transcript, { goal: brief.goal }));
  const whole = all.filter((s) => !s.retake && s.spoken >= MIN_PIECE);
  // Someone talking in passing: a clip that starts in the middle of a thought and never gets to a whole sentence.
  const passing = new Set(spoken.map((e) => e.mediaId));
  for (const s of all) if (!s.continues || s.finished) passing.delete(s.mediaId);
  const lines = whole.some((s) => !passing.has(s.mediaId)) ? whole.filter((s) => !passing.has(s.mediaId)) : whole;
  const ending = closingLine(lines, brief.targetDuration);
  const usable = ending ? lines.filter((s) => !s.invites || s === ending) : lines;
  const openers = usable.filter((s) => s !== ending && s.spoken <= Math.max(6, brief.targetDuration * 0.4) && s.hook > 0.2)
    .sort((a, b) => b.hook + 0.4 * b.value - (a.hook + 0.4 * a.value) || (order.get(a.mediaId)! - order.get(b.mediaId)!) || a.start - b.start);
  const speakers = new Set([...spoken.map((e) => e.mediaId).filter((id) => !passing.has(id)), ...lines.map((s) => s.mediaId)]);
  return { order, spoken, all, lines, passing, speakers, usable, ending, openers };
}

/** The lines for `seconds` of speech, in the order they are heard, `kept` among them. The `tail` is the invitation and what belongs to it. */
export function orderLines({ order, usable, ending }: ReadSpeech, opening: SpeechSegment | null, seconds: number, kept: readonly SpeechSegment[] = []): { sequence: SpeechSegment[]; tail: SpeechSegment[] } {
  const chosen = chooseSentences(usable, seconds, [...new Set([opening, ending, ...kept])].filter((s) => s !== null));
  const chronological = (a: SpeechSegment, b: SpeechSegment) => order.get(a.mediaId)! - order.get(b.mediaId)! || a.start - b.start;
  const after = ending ? chosen.filter((s) => s !== opening && s.mediaId === ending.mediaId && s.index > ending.index) : [];
  const tail = ending ? [ending, ...(after.reduce((sum, s) => sum + s.spoken, 0) <= AFTER_INVITATION ? after.sort(chronological) : [])] : [];
  return { sequence: [...(opening ? [opening] : []), ...chosen.filter((s) => s !== opening && !tail.includes(s)).sort(chronological), ...tail], tail };
}

/** The lines one after another as clips, without their pauses. */
export function layLines(entries: readonly FootageEntry[], { order, all }: ReadSpeech, sequence: readonly SpeechSegment[]): { segments: FirstCutSegment[]; end: number } {
  const segments: FirstCutSegment[] = [];
  let cursor = 0;
  sequence.forEach((sentence, index) => {
    const duration = entries[order.get(sentence.mediaId)!].duration;
    const neighbours = all.filter((s) => s.mediaId === sentence.mediaId);
    const previousEnd = Math.max(0, ...neighbours.filter((s) => s.index < sentence.index).map((s) => s.end));
    const nextStart = Math.min(duration || Infinity, ...neighbours.filter((s) => s.index > sentence.index).map((s) => s.start));
    const role: FirstCutRole = index === 0 ? "hook" : index === sequence.length - 1 ? "closer" : "body";
    const reasons = sentence.reasons.length ? sentence.reasons.join(", ") : "carries the message";
    sentence.ranges.forEach((range, piece) => {
      const from = Math.max(piece === 0 ? Math.min(previousEnd, range.start) : sentence.ranges[piece - 1].end, range.start - HEAD);
      const to = Math.min(piece === sentence.ranges.length - 1 ? Math.max(nextStart, range.end) : sentence.ranges[piece + 1].start, range.end + TAIL);
      const last = segments[segments.length - 1];
      // Consecutive sentences with no pause between them stay one uninterrupted clip.
      if (last && last.mediaId === sentence.mediaId && from - last.sourceEnd >= -0.01 && from - last.sourceEnd < 0.12 && last.role !== "hook") {
        const extra = to - last.sourceEnd;
        segments[segments.length - 1] = { ...last, sourceEnd: to, duration: last.duration + extra, role: role === "closer" ? "closer" : last.role };
        cursor += extra;
        return;
      }
      if (to - from < 0.12) return;
      segments.push({
        mediaId: sentence.mediaId, mediaType: "video", sourceStart: from, sourceEnd: to, start: cursor, duration: to - from,
        role, layer: "main", keepAudio: true, reason: `${reasons.charAt(0).toUpperCase()}${reasons.slice(1)}: “${sentence.text.slice(0, 90)}”`,
      });
      cursor += to - from;
    });
  });
  return { segments, end: cursor };
}

/** The words as they are heard in the cut. */
export const heardWords = (entries: readonly FootageEntry[], order: ReadonlyMap<string, number>, segments: readonly FirstCutSegment[]): { text: string; start: number }[] =>
  segments.flatMap((segment) => (entries[order.get(segment.mediaId)!].transcript?.words ?? [])
    .filter((w) => w.start >= segment.sourceStart && w.start < segment.sourceEnd)
    .map((w) => ({ text: w.text, start: segment.start + w.start - segment.sourceStart })));
