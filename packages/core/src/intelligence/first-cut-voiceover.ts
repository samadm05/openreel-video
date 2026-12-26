import { mentionedCutaways } from "./cutaways";
import { activityShare, type FootageEntry } from "./footage-search";
import {
  describe, describeWindow, hasStory, heardWords, layLines, MIN_PIECE, orderLines, readSpeech, SHOT_SECONDS, snapToBeat, STAGE_RANK, stageOf,
  type FirstCutBrief, type FirstCutSegment, type ShotWindow,
} from "./first-cut-parts";
import { clamp01 } from "./types";

/**
 * The voice-over cut: the speaker opens on camera, the voice carries on over the other footage, the work is shown for a
 * while with only the music, and the speaker comes back to close.
 */

/** Greets the viewer or gives a name, which is how people start a video. English only. */
const GREETING = /^(?:hey|hi|hello|howdy|greetings|welcome|what['’]?s up|good (?:morning|afternoon|evening))\b|\bmy name(?:['’]s| is)\b/i;
const NAMED = /\b(?:I['’]m|I am|[Tt]his is) \p{Lu}\p{L}+ (?:here|from|with|at)\b/u;
const introduces = (text: string) => GREETING.test(text) || NAMED.test(text);

/** Seconds the speaker is seen at the start, unless the first line is shorter. */
const ON_CAMERA = { min: 2, max: 5.5 };
/** A picture that is up for less than this reads as a mistake. */
const SHORTEST_SHOT = 0.9;
/** Share of the cut without speech, when there is music for it, and its limits in seconds. */
const MUSIC_PART = { share: 0.32, most: 0.5, min: 3, max: 14 };
/** Shots last longer while nobody speaks: there is time to watch the work. */
const UNSPOKEN_PACE = 1.9;
const CTA_PICTURE = 2.5;
const IMAGE_SECONDS = 4;
/** Appear just before the word, the way an editor would cut. */
const LEAD = 0.1;

/** A stretch of picture without a cut in it. What was shown is not shown again. */
interface Take extends ShotWindow { readonly terms: ReadonlySet<string>; readonly key: number; free: { start: number; end: number }[]; used: number }

function takesOf(entries: readonly FootageEntry[], goal: ReadonlySet<string>): Take[] {
  return entries.flatMap((entry, order): Take[] => {
    const image = entry.mediaType === "image";
    const shots = image ? [null] : entry.analysis?.shots.length ? entry.analysis.shots.filter((s) => !s.issues.includes("black")) : [null];
    return shots.flatMap((shot) => {
      const first = shot?.start ?? 0, last = image ? IMAGE_SECONDS : shot?.end ?? entry.duration;
      // The first and last moments of a take are usually the camera settling.
      const settle = !image && last - first > 3 ? 0.25 : 0;
      const start = first + settle, end = last - settle;
      if (end - start < SHORTEST_SHOT) return [];
      const { terms } = describeWindow(entry, start, end);
      const matched = [...goal].filter((term) => terms.has(term));
      const relevance = goal.size ? clamp01(matched.length / Math.min(3, goal.size)) : 0;
      const score = 0.5 * (shot?.quality ?? 0.5) + 0.35 * relevance + 0.15 * (shot ? clamp01(shot.motion / 0.25) : 0.2);
      return [{ entry, order, start, end, score, stage: stageOf(terms), talking: activityShare(entry.analysis, start, end), shot, matched, terms, key: shot?.keyTime ?? (start + end) / 2, free: [{ start, end }], used: 0 }];
    });
  });
}

const longest = (take: Take) => Math.max(0, ...take.free.map((r) => r.end - r.start));
const unseen = (takes: readonly Take[]) => takes.reduce((sum, take) => sum + take.free.reduce((n, r) => n + (r.end - r.start >= SHORTEST_SHOT ? r.end - r.start : 0), 0), 0);

/** Take up to `seconds` of a take, around its best moment the first time. Leaves no scraps that are too short to show. */
function grab(take: Take, seconds: number): { start: number; duration: number } {
  const holding = take.free.find((r) => take.key >= r.start && take.key <= r.end && r.end - r.start >= Math.min(seconds, longest(take)) - 1e-6);
  const range = holding ?? take.free.reduce((best, r) => (r.end - r.start > best.end - best.start ? r : best));
  const duration = Math.min(seconds, range.end - range.start);
  let start = Math.min(range.end - duration, Math.max(range.start, take.key - duration / 2));
  if (start - range.start < SHORTEST_SHOT) start = range.start;
  else if (range.end - start - duration < SHORTEST_SHOT) start = range.end - duration;
  take.free = [...take.free.filter((r) => r !== range), { start: range.start, end: start }, { start: start + duration, end: range.end }].filter((r) => r.end - r.start >= SHORTEST_SHOT);
  take.used++;
  return { start, duration };
}

const picture = (take: Take, from: { start: number; duration: number }, start: number, rest: Pick<FirstCutSegment, "role" | "layer" | "reason">): FirstCutSegment => {
  const image = take.entry.mediaType === "image";
  return {
    mediaId: take.entry.mediaId, mediaType: image ? "image" : "video", sourceStart: image ? 0 : from.start, sourceEnd: image ? from.duration : from.start + from.duration,
    start, duration: from.duration, keepAudio: false, ...rest,
  };
};

/**
 * Plan a voice-over cut, or null when the footage cannot carry one: nobody speaks, or there is too little besides the
 * speaker to show. `wanted` is whether it was asked for; otherwise it has to fit well.
 */
export function planVoiceover(entries: readonly FootageEntry[], brief: FirstCutBrief, goal: ReadonlySet<string>, notices: string[], wanted: boolean): FirstCutSegment[] | null {
  const speech = readSpeech(entries, brief), { order, usable, ending, openers, passing, speakers } = speech;
  const takes = takesOf(entries.filter((e) => !speakers.has(e.mediaId)), goal);
  const files = new Set(takes.map((take) => take.entry.mediaId)).size;
  if (!usable.length || !takes.length || (!wanted && files < 3)) return null;
  const length = SHOT_SECONDS[brief.pacing], target = brief.targetDuration;
  const cardTime = brief.ctaText?.trim() && ending ? CTA_PICTURE : 0;

  // People start with a greeting, so the cut does too, unless something was said before it. Alternatives open on the strongest lines instead.
  const greeting = usable.filter((s, i) => s !== ending && s.spoken <= 8 && introduces(s.text) && usable[i - 1]?.mediaId !== s.mediaId).sort((a, b) => order.get(a.mediaId)! - order.get(b.mediaId)!)[0];
  const openings = [...(greeting ? [greeting] : []), ...openers.filter((s) => s !== greeting)];
  const opening = openings.length ? openings[(brief.variant ?? 0) % openings.length] : null;
  const hoped = brief.music ? Math.min(MUSIC_PART.max, Math.max(MUSIC_PART.min, target * MUSIC_PART.share), unseen(takes) / 2) : 0;
  const seconds = target - cardTime - (hoped >= MUSIC_PART.min ? hoped : 0);
  // After the greeting comes what the video is about.
  const about = opening && opening === greeting ? usable[usable.indexOf(opening) + 1] : undefined;
  const fits = about && about !== ending && about.mediaId === opening!.mediaId && opening!.spoken + about.spoken + (ending?.spoken ?? 0) <= seconds;
  const { sequence, tail } = orderLines(speech, opening, seconds, fits ? [about] : []);
  // Without an invitation the last line is the one the speaker comes back for.
  const closing = tail.length ? tail : sequence.length > 2 ? sequence.slice(-1) : [];
  const body = sequence.slice(0, sequence.length - closing.length);
  const voice = layLines(entries, speech, body), outro = layLines(entries, speech, closing);
  if (!voice.segments.length) return null;

  const segments = voice.segments.map((s, i): FirstCutSegment => ({ ...s, role: i === 0 || s.role === "hook" ? "hook" : "body" }));
  const words = heardWords(entries, order, voice.segments);
  const firstLine = segments.filter((s) => s.role === "hook").reduce((end, s) => Math.max(end, s.start + s.duration), 0);
  const nextWord = (time: number) => words.find((w) => w.start >= time)?.start ?? voice.end;
  const from = Math.min(voice.end, body.length > 1 && firstLine >= ON_CAMERA.min && firstLine <= ON_CAMERA.max ? firstLine : Math.max(0, nextWord(Math.min(ON_CAMERA.max, Math.max(ON_CAMERA.min, firstLine))) - LEAD));
  const covered = voice.end - from;
  // With next to nothing said after the opening there is no voice to carry on over anything.
  if (covered < 3 && !(wanted && brief.music)) return null;
  const material = unseen(takes) - cardTime;
  if (material < covered * (wanted ? 0.6 : 0.9)) return null;

  const talkative = (take: Take) => take.talking >= 0.5 || passing.has(take.entry.mediaId);
  const staged = hasStory(takes), rank = (take: Take) => (staged ? STAGE_RANK[take.stage] : 0);
  const cards = cardTime ? [...takes].filter((t) => longest(t) >= CTA_PICTURE - 0.05).sort((a, b) => +talkative(a) - +talkative(b) || rank(b) - rank(a) || b.score - a.score || a.order - b.order) : [];
  const card = cards[0] ? { take: cards[0], from: grab(cards[0], CTA_PICTURE) } : null;

  // Pictures that somebody mentions go where they are mentioned.
  const showable = [...takes].filter((take) => longest(take) >= SHORTEST_SHOT).sort((a, b) => b.score - a.score || a.order - b.order || a.start - b.start);
  const mentions = mentionedCutaways(showable.map((take) => ({ duration: Math.min(longest(take), length), terms: take.terms, source: take.entry.mediaId, rank: rank(take) })), words, from, voice.end)
    .map((placed) => { const take = showable[placed.index]; return { ...placed, take, held: { start: 0, duration: 0 } }; });

  // The part without speech takes its shots before the rest is handed out: they are the ones people look at longest.
  const spare = material - covered - 0.1;
  const missing = target - voice.end - outro.end - cardTime;
  const quiet = brief.music ? Math.min(missing, target * MUSIC_PART.most, spare) : 0;
  const watched: { take: Take; from: { start: number; duration: number } }[] = [];
  if (quiet >= MUSIC_PART.min - 0.5) {
    const each = quiet / Math.max(1, Math.round(quiet / (length * UNSPOKEN_PACE)));
    let left = quiet;
    // What a mentioned clip needs for the moment it is mentioned is not used up here.
    const room = (take: Take) => longest(take) - (mentions.find((m) => m.take === take)?.duration ?? 0);
    while (left >= SHORTEST_SHOT) {
      const choice = [...takes].filter((take) => room(take) >= SHORTEST_SHOT)
        .sort((a, b) => a.used - b.used || +(room(b) >= Math.min(each, left) - 0.05) - +(room(a) >= Math.min(each, left) - 0.05) || +talkative(a) - +talkative(b) || rank(b) - rank(a) || (b.shot?.motion ?? 0) + b.score - (a.shot?.motion ?? 0) - a.score || a.order - b.order)[0];
      if (!choice) break;
      const seconds = left - each < SHORTEST_SHOT ? left : each;
      const piece = grab(choice, Math.min(seconds, room(choice)));
      watched.push({ take: choice, from: piece });
      left -= piece.duration;
    }
    watched.sort((a, b) => rank(a.take) - rank(b.take));
  }
  for (const mention of mentions) mention.held = grab(mention.take, mention.duration);

  // The voice carries on over the pictures: one from every clip before a second from any, and never the same clip twice in a row while there is a choice.
  const cover: FirstCutSegment[] = [];
  const show = (take: Take, piece: { start: number; duration: number }, start: number, said: readonly string[] = []) => cover.push(picture(take, piece, start, {
    role: "broll", layer: "overlay",
    reason: `Shown while the voice carries on${said.length ? `, as “${said.slice(0, 3).join(", ")}” is said` : ""}: ${describe(take, "broll").toLowerCase()}`,
  }));
  const waiting = [...mentions];
  const cutPoint = (time: number, room: number) => words.map((w) => w.start - LEAD).filter((t) => Math.abs(t - time) <= room).sort((a, b) => Math.abs(a - time) - Math.abs(b - time))[0] ?? time;
  let at = from;
  while (at < voice.end - 0.05) {
    const next = waiting[0], until = next?.start ?? voice.end, gap = until - at;
    if (next && gap < SHORTEST_SHOT) {
      waiting.shift();
      const seconds = Math.min(next.held.duration, voice.end - at);
      show(next.take, { start: next.held.start, duration: seconds }, at, next.said);
      at += seconds;
      continue;
    }
    const count = Math.max(1, Math.round(gap / length));
    let end = count === 1 ? until : cutPoint(at + gap / count, (0.35 * gap) / count);
    if (until - end < SHORTEST_SHOT) end = until;
    const seconds = end - at, beside = (take: Take) => take.entry.mediaId === cover[cover.length - 1]?.mediaId || (end === until && take === next?.take);
    const choice = takes.filter((take) => longest(take) >= Math.min(seconds, SHORTEST_SHOT))
      .sort((a, b) => +beside(a) - +beside(b) || a.used - b.used || rank(a) - rank(b) || +(longest(b) >= seconds - 0.05) - +(longest(a) >= seconds - 0.05) || +talkative(a) - +talkative(b) || b.score - a.score || a.order - b.order || a.start - b.start)[0];
    if (!choice) { at = until; continue; }
    // A take that is a little too short leaves the next one more to do, not a glimpse of the speaker.
    const reach = Math.min(seconds, longest(choice)), left = until - at - reach;
    const piece = grab(choice, left > 0.01 && left < SHORTEST_SHOT ? Math.max(SHORTEST_SHOT, until - at - SHORTEST_SHOT) : seconds);
    show(choice, piece, at);
    at += piece.duration;
  }
  // A scrap at the end would only flash by. The speaker is back a moment earlier instead.
  while (cover.length && cover[cover.length - 1].duration < SHORTEST_SHOT - 1e-6) cover.pop();
  // The last words are spoken over the first shot of the part without speech, when nothing else is left for them.
  const shown = Math.max(from, ...cover.map((s) => s.start + s.duration)), hole = voice.end - shown, first = watched[0];
  if (first && hole > 0.01 && first.take.entry.mediaType === "video" && first.from.duration - hole >= SHORTEST_SHOT) {
    show(first.take, { start: first.from.start, duration: hole }, shown);
    first.from = { start: first.from.start + hole, duration: first.from.duration - hole };
  }
  const seen = cover.reduce((sum, s) => sum + s.duration, 0);
  if (seen < covered - 0.5) notices.push("There is not enough other footage to show all the way through, so the speaker is seen for part of it.");

  let cursor = voice.end;
  const beats = brief.music?.beats;
  watched.forEach(({ take, from: piece }, index) => {
    const beat = snapToBeat(cursor + piece.duration, beats, Math.min(0.45, piece.duration / 3));
    const seconds = beat - cursor <= piece.duration + 1e-6 && beat - cursor >= MIN_PIECE ? beat - cursor : piece.duration;
    segments.push(picture(take, { start: piece.start, duration: seconds }, cursor, {
      role: "broll", layer: "main", reason: `${index ? "More of the work" : "The work itself"}, with only the music: ${describe(take, "broll").toLowerCase()}`,
    }));
    cursor += seconds;
  });
  for (const s of outro.segments) segments.push({ ...s, start: s.start + cursor, role: "closer" });
  cursor += outro.end;
  if (card) {
    segments.push(picture(card.take, card.from, cursor, { role: "closer", layer: "main", reason: `Closing shot under the call to action: ${describe(card.take, "closer").toLowerCase()}` }));
    cursor += card.from.duration;
  }
  if (!brief.music && missing >= MUSIC_PART.min && spare >= MUSIC_PART.min)
    notices.push("Add music to also get a part that shows the work without talking.");
  if (cursor < target * 0.75)
    notices.push(`The useful speech${watched.length ? " and the other footage add" : " adds"} up to ${cursor.toFixed(1)} s, short of the ${target} s you asked for. Nothing was stretched or repeated to fill it.`);
  return [...segments, ...cover];
}
