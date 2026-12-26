import { placeCutaways } from "./cutaways";
import { activityShare, footageTerms, type FootageEntry } from "./footage-search";
import {
  CLOSING_SHOT, CUTAWAY_AFTER, describe, describeWindow, hasStory, heardWords, layLines, MIN_PIECE, ONE_INVITATION, orderLines, readSpeech, SHOT_SECONDS, shotWindows, snapToBeat, STAGE_RANK, storyOrder,
  type FirstCutBrief, type FirstCutPlan, type FirstCutRole, type FirstCutSegment, type FirstCutTitle, type ShotWindow,
} from "./first-cut-parts";
import { planVoiceover } from "./first-cut-voiceover";

export type { FirstCutApproach, FirstCutBrief, FirstCutPacing, FirstCutPlan, FirstCutRole, FirstCutSegment, FirstCutTitle } from "./first-cut-parts";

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

function planTalking(entries: readonly FootageEntry[], brief: FirstCutBrief, goal: ReadonlySet<string>, notices: string[]): FirstCutSegment[] {
  const speech = readSpeech(entries, brief), { order, spoken, passing, speakers, openers } = speech;
  const opening = openers.length ? openers[(brief.variant ?? 0) % openers.length] : null;
  const { segments, end: spokenEnd } = layLines(entries, speech, orderLines(speech, opening, brief.targetDuration).sequence);
  let cursor = spokenEnd;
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
  const words = heardWords(entries, order, segments);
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
  if ((brief.approach === "talking" || brief.approach === "voiceover") && !words) throw new Error("A cut built on speech needs a transcript. Transcribe the footage first, or choose a montage.");
  const speaks = brief.approach === "auto" ? words >= 12 : brief.approach !== "montage";
  const wanted = brief.approach === "voiceover";
  const voiceover = wanted || (brief.approach === "auto" && speaks && brief.targetDuration <= ONE_INVITATION) ? planVoiceover(pictures, brief, goal, notices, wanted) : null;
  if (wanted && !voiceover) notices.push("There is too little to show besides the speaker for a voice-over, so the cut stays on the speaker.");
  const approach: FirstCutPlan["approach"] = voiceover ? "voiceover" : speaks ? "talking" : "montage";
  if (approach === "montage" && !words && pictures.some((e) => (e.analysis?.shots ?? []).some((s) => activityShare(e.analysis, s.start, s.end) > 0.6) && !e.analysis?.audio?.steady))
    notices.push("Some footage seems to contain speech. Transcribe it to build the cut around what is said.");
  const segments = voiceover ?? (approach === "talking" ? planTalking(pictures, brief, goal, notices) : planMontage(pictures, brief, goal, notices));
  if (!segments.length) throw new Error("No usable footage was found. The clips may be black, silent or too short.");
  const duration = Math.max(...segments.map((s) => s.start + s.duration));

  const titles: FirstCutTitle[] = [];
  const hook = brief.hookText?.trim(), cta = brief.ctaText?.trim();
  const ctaLength = cta ? Math.min(4, Math.max(2, duration * 0.18)) : 0;
  if (hook) titles.push({ kind: "hook", text: hook, start: 0, duration: Math.min(3, Math.max(1, duration - ctaLength)) });
  if (cta) titles.push({ kind: "cta", text: cta, start: Math.max(0, duration - ctaLength), duration: Math.min(ctaLength, duration) });
  return { approach, duration, segments, titles, notices };
}
