import type { Transcript } from "../captions/transcript";
import { placeCutaways } from "./cutaways";
import { activityShare, footageTerms, type FootageEntry } from "./footage-search";
import { scoreSpeech, type SpeechSegment } from "./speech-scoring";
import { clamp01, type ShotAnalysis } from "./types";

/**
 * Automatic first cut: pick, order and trim footage for a brief. It only plans. The plan is turned into ordinary clips,
 * text and captions afterwards, so everything it proposes stays editable, and every choice carries a plain reason.
 */
export type FirstCutPacing = "calm" | "balanced" | "fast";
export type FirstCutApproach = "auto" | "talking" | "montage";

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
  readonly approach: "talking" | "montage";
  readonly duration: number;
  readonly segments: readonly FirstCutSegment[];
  readonly titles: readonly FirstCutTitle[];
  /** What the plan could not do, in words for the user. */
  readonly notices: readonly string[];
}

const SHOT_SECONDS: Record<FirstCutPacing, number> = { calm: 4.2, balanced: 2.6, fast: 1.6 };
const CUTAWAY_AFTER: Record<FirstCutPacing, number> = { calm: 9, balanced: 6, fast: 4 };
const HEAD = 0.06;
const TAIL = 0.12;
const MIN_PIECE = 0.3;

type Stage = "before" | "during" | "after";
interface ShotWindow { entry: FootageEntry; order: number; start: number; end: number; score: number; stage: Stage; talking: number; shot: ShotAnalysis | null; matched: string[] }

const stageOf = (terms: ReadonlySet<string>): Stage =>
  terms.has("after") || terms.has("result") || terms.has("finish") || terms.has("reveal") ? "after"
    : terms.has("before") || terms.has("dirty") || terms.has("problem") ? "before" : "during";

function describeWindow(entry: FootageEntry, start: number, end: number): { terms: Set<string>; notes: string[] } {
  const notes = (entry.analysis?.notes ?? []).filter((n) => n.start < end && (n.end > start || (n.end === n.start && n.end >= start)));
  const text = [entry.mediaName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "), ...notes.flatMap((n) => [n.text, ...n.tags])].join(" ");
  return { terms: new Set(footageTerms(text)), notes: notes.map((n) => n.text) };
}

/** Usable picture windows of about `length` seconds, a few per long shot, best moments centred where possible. `taken` is not shown again. */
function shotWindows(entries: readonly FootageEntry[], length: number, goal: ReadonlySet<string>, taken?: ShotWindow): ShotWindow[] {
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

const snapToBeat = (time: number, beats: readonly number[] | undefined, window: number): number => {
  if (!beats?.length) return time;
  let best = time, distance = window;
  for (const beat of beats) if (Math.abs(beat - time) < distance) { distance = Math.abs(beat - time); best = beat; }
  return best;
};

const describe = (window: ShotWindow, role: FirstCutRole): string => {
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
const CLOSING_SHOT = { min: 1, max: 4 };
const STAGE_RANK: Record<Stage, number> = { before: 0, during: 1, after: 2 };
const hasStory = (windows: readonly ShotWindow[]) => windows.some((w) => w.stage === "before") && windows.some((w) => w.stage === "after");
/** Footage order, except that a before/after story runs from the problem to the result. */
const storyOrder = (staged: boolean) => (a: ShotWindow, b: ShotWindow) => (staged ? STAGE_RANK[a.stage] - STAGE_RANK[b.stage] : 0) || a.order - b.order || a.start - b.start;

function planMontage(entries: readonly FootageEntry[], brief: FirstCutBrief, goal: ReadonlySet<string>, notices: string[]): FirstCutSegment[] {
  const length = SHOT_SECONDS[brief.pacing];
  const pool = shotWindows(entries, length, goal);
  if (!pool.length) return [];
  const wanted = Math.max(2, Math.round(brief.targetDuration / length));
  const picked: ShotWindow[] = [];
  const used = new Map<string, number>();
  const rest = [...pool];
  let total = 0;
  while (rest.length && picked.length < wanted + 4 && total < brief.targetDuration - 0.05) {
    // Spread the cut across the footage: every extra window from the same file is worth less.
    let best = 0, bestScore = -Infinity;
    rest.forEach((window, index) => {
      const score = window.score - 0.18 * (used.get(window.entry.mediaId) ?? 0);
      if (score > bestScore + 1e-9) { bestScore = score; best = index; }
    });
    const [window] = rest.splice(best, 1);
    picked.push(window);
    used.set(window.entry.mediaId, (used.get(window.entry.mediaId) ?? 0) + 1);
    total += window.end - window.start;
  }
  const staged = hasStory(picked);
  const natural = storyOrder(staged);
  const byScore = [...picked].sort((a, b) => b.score - a.score || natural(a, b));
  // With a before/after story the result is the hook: open on it, then go back to how it started.
  const openers = staged ? [...byScore.filter((w) => w.stage === "after"), ...byScore.filter((w) => w.stage !== "after")] : byScore;
  const opener = picked.length > 2 ? openers[(brief.variant ?? 0) % openers.length] : null;
  const body = picked.filter((w) => w !== opener).sort(natural);
  const ordered = opener ? [opener, ...body] : body;

  const segments: FirstCutSegment[] = [];
  let cursor = 0;
  ordered.forEach((window, index) => {
    const remaining = brief.targetDuration - cursor;
    if (remaining < MIN_PIECE) return;
    const available = window.end - window.start;
    let end = cursor + Math.min(available, remaining);
    const beat = snapToBeat(end, brief.music?.beats, Math.min(0.45, available / 3));
    if (beat - cursor >= MIN_PIECE && beat - cursor <= available + 1e-6 && beat <= brief.targetDuration + 1e-6) end = beat;
    const duration = end - cursor;
    if (duration < MIN_PIECE) return;
    const role: FirstCutRole = index === 0 ? "hook" : index === ordered.length - 1 ? "closer" : "body";
    const image = window.entry.mediaType === "image";
    segments.push({
      mediaId: window.entry.mediaId, mediaType: image ? "image" : "video",
      sourceStart: image ? 0 : window.start, sourceEnd: image ? duration : window.start + duration,
      start: cursor, duration, role, layer: "main", keepAudio: !brief.music, reason: describe(window, role),
    });
    cursor = end;
  });
  if (cursor < brief.targetDuration - 0.5)
    notices.push(`There is only enough distinct footage for ${cursor.toFixed(1)} s of the ${brief.targetDuration} s you asked for.`);
  return segments;
}

/** Up to this many seconds, a cut asks the viewer to act once, at the end. In a longer one the speaker's own order stands. */
const ONE_INVITATION = 90;
/** What is said right after the invitation ("we'll help you out") may stay behind it, up to this many seconds. */
const AFTER_INVITATION = 5;

/** The line a short cut should end on: the invitation that says the most. */
function closingLine(lines: readonly SpeechSegment[], seconds: number): SpeechSegment | null {
  if (seconds > ONE_INVITATION) return null;
  const weight = (s: SpeechSegment) => s.value + 0.01 * Math.min(10, new Set(footageTerms(s.text)).size);
  return lines.filter((s) => s.invites && s.spoken <= Math.max(6, seconds * 0.4))
    .reduce<SpeechSegment | null>((best, s) => (best && weight(best) > weight(s) + 1e-9 ? best : s), null);
}

function chooseSentences(all: readonly SpeechSegment[], budget: number, fixed: readonly SpeechSegment[]): SpeechSegment[] {
  const chosen = new Set(fixed);
  let left = budget - fixed.reduce((sum, s) => sum + s.spoken, 0);
  const candidates = all.filter((s) => !chosen.has(s));
  const before = new Map(all.flatMap((s, i) => (all[i - 1]?.mediaId === s.mediaId ? [[s, all[i - 1]] as const] : [])));
  for (;;) {
    let best: SpeechSegment | null = null, bestScore = 0;
    for (const segment of candidates) {
      if (chosen.has(segment) || segment.spoken + HEAD + TAIL > left + 0.35) continue;
      const lead = segment.continues ? before.get(segment) : undefined;
      if (lead && !chosen.has(lead)) continue;
      const neighbour = [...chosen].some((c) => c.mediaId === segment.mediaId && Math.abs(c.index - segment.index) === 1);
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

function planTalking(entries: readonly FootageEntry[], brief: FirstCutBrief, goal: ReadonlySet<string>, notices: string[]): FirstCutSegment[] {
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
  const opening = openers.length ? openers[(brief.variant ?? 0) % openers.length] : null;
  const chosen = chooseSentences(usable, brief.targetDuration, [opening, ending].filter((s) => s !== null));
  const chronological = (a: SpeechSegment, b: SpeechSegment) => order.get(a.mediaId)! - order.get(b.mediaId)! || a.start - b.start;
  const after = ending ? chosen.filter((s) => s !== opening && s.mediaId === ending.mediaId && s.index > ending.index) : [];
  const tail = ending ? [ending, ...(after.reduce((sum, s) => sum + s.spoken, 0) <= AFTER_INVITATION ? after.sort(chronological) : [])] : [];
  const sequence = [...(opening ? [opening] : []), ...chosen.filter((s) => s !== opening && !tail.includes(s)).sort(chronological), ...tail];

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
  const spokenEnd = cursor;
  // The words rarely end on the requested second. With a call to action, the rest is one more picture under it.
  const left = brief.targetDuration - cursor;
  let closing: ShotWindow | undefined;
  if (brief.ctaText?.trim() && left >= CLOSING_SHOT.min) {
    const hold = Math.min(left, CLOSING_SHOT.max);
    const speaking = new Set(spoken.map((e) => e.mediaId));
    closing = shotWindows(entries.filter((e) => !speaking.has(e.mediaId)), hold, goal)
      .filter((w) => w.end - w.start >= hold - 0.05)
      .sort((a, b) => +(a.talking >= 0.5) - +(b.talking >= 0.5) || STAGE_RANK[b.stage] - STAGE_RANK[a.stage] || b.score - a.score || a.order - b.order || a.start - b.start)[0];
    if (closing) {
      const image = closing.entry.mediaType === "image";
      segments.push({
        mediaId: closing.entry.mediaId, mediaType: image ? "image" : "video", sourceStart: image ? 0 : closing.start, sourceEnd: image ? hold : closing.end,
        start: cursor, duration: image ? hold : closing.end - closing.start, role: "closer", layer: "main", keepAudio: false,
        reason: `Closing shot under the call to action: ${describe(closing, "closer").toLowerCase()}`,
      });
      cursor += segments[segments.length - 1].duration;
    }
  }
  if (cursor < brief.targetDuration * 0.75)
    notices.push(`The useful speech adds up to ${spokenEnd.toFixed(1)} s, short of the ${brief.targetDuration} s you asked for. Nothing was stretched or repeated to fill it.`);

  // Cutaways: pictures of the subject over long talking stretches, with the voice carrying on underneath.
  const speakers = new Set([...spoken.map((e) => e.mediaId).filter((id) => !passing.has(id)), ...lines.map((s) => s.mediaId)]);
  const length = SHOT_SECONDS[brief.pacing];
  const talkative = (window: ShotWindow) => window.talking >= 0.5 || passing.has(window.entry.mediaId);
  // The picture that closes the cut is not shown before it.
  const pool = shotWindows(entries.filter((e) => !speakers.has(e.mediaId)), length, goal, closing)
    .sort((a, b) => b.score - a.score || a.order - b.order || a.start - b.start);
  // One picture from every clip before a second from any of them. Sound nobody has listened to may be a person talking, or just the street: those clips come last in a round.
  const turn = new Map<string, number>(closing ? [[closing.entry.mediaId, 1]] : []);
  const cutaways = pool.map((window) => { const round = turn.get(window.entry.mediaId) ?? 0; turn.set(window.entry.mediaId, round + 1); return { window, round }; })
    .sort((a, b) => a.round - b.round || +talkative(a.window) - +talkative(b.window)).map(({ window }) => window);
  const opens = Math.max(2.5, segments.find((s) => s.role !== "hook")?.start ?? 2.5) + 0.8;
  const words = segments.flatMap((segment) => (entries[order.get(segment.mediaId)!].transcript?.words ?? [])
    .filter((w) => w.start >= segment.sourceStart && w.start < segment.sourceEnd)
    .map((w) => ({ text: w.text, start: segment.start + w.start - segment.sourceStart })));
  // Closer together than usual when that is what it takes to show every clip once.
  const room = (spokenEnd - 1 - opens) / Math.max(1, turn.size) - length;
  const gap = Math.min(CUTAWAY_AFTER[brief.pacing], Math.max(length, room));
  const jumps = segments.filter((s, i) => i > 0 && s.layer === "main" && segments[i - 1].mediaId === s.mediaId).map((s) => s.start);
  const staged = hasStory(cutaways);
  const candidates = cutaways.map((window) => ({
    duration: Math.min(window.end - window.start, length), terms: describeWindow(window.entry, window.start, window.end).terms,
    source: window.entry.mediaId, rank: staged ? STAGE_RANK[window.stage] : 0,
  }));
  for (const { index, start, duration, said } of placeCutaways(candidates, words, { from: opens, to: spokenEnd - 1, gap, jumps })) {
    const window = cutaways[index];
    const image = window.entry.mediaType === "image";
    segments.push({
      mediaId: window.entry.mediaId, mediaType: image ? "image" : "video", sourceStart: image ? 0 : window.start,
      sourceEnd: image ? duration : window.start + duration, start, duration, role: "broll", layer: "overlay", keepAudio: false,
      reason: `Cutaway${said.length ? ` as “${said.slice(0, 3).join(", ")}” is said` : ""}: ${describe(window, "broll").toLowerCase()}`,
    });
  }
  return segments;
}

export function planFirstCut(entries: readonly FootageEntry[], input: FirstCutBrief): FirstCutPlan {
  const brief = { ...input, targetDuration: Math.min(3600, Math.max(3, input.targetDuration)) };
  const goal = new Set(footageTerms(brief.goal));
  const notices: string[] = [];
  const pictures = entries.filter((e) => e.mediaType !== "audio");
  if (!pictures.length) throw new Error("Add at least one video or image to make a first cut.");
  const words = entries.reduce((sum, e) => sum + (e.mediaType === "video" ? e.transcript?.words.length ?? 0 : 0), 0);
  if (brief.approach === "talking" && !words) throw new Error("A talking cut needs a transcript. Transcribe the footage first, or choose a montage.");
  const approach = brief.approach === "auto" ? (words >= 12 ? "talking" : "montage") : brief.approach;
  if (approach === "montage" && !words && pictures.some((e) => (e.analysis?.shots ?? []).some((s) => activityShare(e.analysis, s.start, s.end) > 0.6) && !e.analysis?.audio?.steady))
    notices.push("Some footage seems to contain speech. Transcribe it to build the cut around what is said.");
  const segments = approach === "talking" ? planTalking(pictures, brief, goal, notices) : planMontage(pictures, brief, goal, notices);
  if (!segments.length) throw new Error("No usable footage was found. The clips may be black, silent or too short.");
  const duration = Math.max(...segments.map((s) => s.start + s.duration));

  const titles: FirstCutTitle[] = [];
  const hook = brief.hookText?.trim(), cta = brief.ctaText?.trim();
  const ctaLength = cta ? Math.min(4, Math.max(2, duration * 0.18)) : 0;
  if (hook) titles.push({ kind: "hook", text: hook, start: 0, duration: Math.min(3, Math.max(1, duration - ctaLength)) });
  if (cta) titles.push({ kind: "cta", text: cta, start: Math.max(0, duration - ctaLength), duration: Math.min(ctaLength, duration) });
  return { approach, duration, segments, titles, notices };
}
