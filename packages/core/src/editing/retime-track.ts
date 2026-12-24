import type { Clip, Marker, Project, Subtitle } from "../types";
import { createClipFragment } from "./clip-fragments";
import { diffPlan, pruneTransitions } from "./premiere-edits";
import { findLinkedPartners } from "./split-edit";
import { collections, type TimelineToolPlan } from "./timeline-tool-edit";

export interface SourceRange { readonly inPoint: number; readonly outPoint: number }
type Timed = { readonly id: string; readonly trackId: string; readonly startTime: number; readonly duration: number };

/** One clip of the edited track, before and after. `content` is how far the picture inside it moved. */
interface Slot { readonly from: number; readonly to: number; readonly start: number; readonly end: number; readonly content: number }

/**
 * Change which part of the source some clips of one track show, and keep the rest of the edit together: the clips
 * after them move along, so nothing overlaps and no hole opens, and captions, titles, cutaways, graphics and markers
 * stay on the picture they belong to. What ran to the end still runs to the end. Locked tracks do not move.
 *
 * `hold` lets clips on other tracks stay up longer, as far as the next item on their track allows.
 */
export function planRetimeClips(
  project: Project, trackId: string, ranges: ReadonlyMap<string, SourceRange>, label: string, hold: ReadonlyMap<string, number> = new Map(),
): TimelineToolPlan {
  const edited = project.timeline.tracks.find((track) => track.id === trackId);
  if (!edited) throw new Error("This track is no longer available.");
  if (edited.locked) throw new Error("Unlock the track before editing.");
  const fps = project.settings.frameRate > 0 ? project.settings.frameRate : 30;
  const frame = 1 / fps, near = (a: number, b: number) => Math.abs(a - b) < frame / 2;
  const snap = (time: number) => Math.round(time * fps) / fps;
  const locked = new Set(project.timeline.tracks.filter((track) => track.locked).map((track) => track.id));
  const media = new Map(project.mediaLibrary.items.map((item) => [item.id, item]));

  /** The same clip showing another stretch of its own time. Its fades stay at its ends. */
  const piece = (clip: Clip, offset: number, startTime: number, duration: number): Clip => ({
    ...createClipFragment(clip, { fromTime: clip.startTime + offset, startTime, duration, inserted: false }, clip.id, project),
    metadata: clip.metadata, ...(clip.fade ? { fade: clip.fade } : {}),
  });
  /** Timeline seconds that the source still has after the end of a clip. */
  const spare = (clip: Clip): number => {
    const item = media.get(clip.mediaId), rate = Math.abs(clip.speed ?? 1);
    if (item?.type === "image" || clip.metadata?.motionClip) return Infinity;
    if (clip.speedKeyframes?.length || clip.freezeFrames?.length) return 0;
    return Math.max(0, clip.reversed ? clip.inPoint : (item?.metadata.duration || clip.outPoint) - clip.outPoint) / rate;
  };

  const slots: Slot[] = [], moved = new Map<string, Clip>();
  let shift = 0;
  const clips = [...edited.clips].sort((a, b) => a.startTime - b.startTime);
  for (const clip of clips) {
    const startTime = clip.startTime + shift, range = ranges.get(clip.id);
    let offset = 0, duration = clip.duration;
    if (range) {
      if (clip.speedKeyframes?.length || clip.freezeFrames?.length) throw new Error("This clip has a speed ramp or a freeze frame. Remove it before changing the clip's length this way.");
      if (!(range.outPoint > range.inPoint) || range.inPoint < 0) throw new Error("The new range must start before it ends.");
      const rate = Math.abs(clip.speed ?? 1);
      offset = (clip.reversed ? clip.outPoint - range.outPoint : range.inPoint - clip.inPoint) / rate;
      duration = Math.max(frame, snap((range.outPoint - range.inPoint) / rate));
      if (offset + duration - clip.duration > spare(clip) + frame) throw new Error("The source is not long enough for that range.");
    }
    const next = range ? piece(clip, offset, startTime, duration) : { ...clip, startTime };
    moved.set(clip.id, next);
    for (const partner of findLinkedPartners(clip, project.timeline.tracks)) {
      if (locked.has(partner.track.id) || !near(partner.clip.startTime, clip.startTime) || !near(partner.clip.duration, clip.duration)) continue;
      moved.set(partner.clip.id, range ? piece(partner.clip, offset, startTime, duration) : { ...partner.clip, startTime });
    }
    slots.push({ from: clip.startTime, to: clip.startTime + clip.duration, start: startTime, end: startTime + duration, content: startTime - offset - clip.startTime });
    shift += duration - clip.duration;
  }
  const oldEnd = Math.max(0, ...slots.map((slot) => slot.to)), newEnd = Math.max(0, ...slots.map((slot) => slot.end));

  const slotAt = (time: number) => slots.find((slot) => time >= slot.from - 1e-6 && time < slot.to - 1e-6);
  /** Where the picture shown at `time` is now. */
  const follow = (time: number): number => {
    const slot = slotAt(time);
    if (slot) return near(time, slot.from) ? slot.start : Math.min(slot.end, Math.max(slot.start, time + slot.content));
    const before = [...slots].reverse().find((item) => item.to <= time + 1e-6);
    return before ? time + before.end - before.to : time;
  };
  const place = <T extends Timed>(item: T): { startTime: number; duration: number } => {
    const end = item.startTime + item.duration;
    // Music plays under everything: it keeps its own start.
    const music = project.timeline.tracks.find((track) => track.id === item.trackId)?.role === "music";
    const startTime = music ? item.startTime : follow(item.startTime);
    const toTheEnd = end >= oldEnd - frame && end <= oldEnd + frame;
    return { startTime, duration: toTheEnd ? Math.max(frame, newEnd - startTime) : item.duration + (hold.get(item.id) ?? 0) };
  };
  /** Items of one track in order, each ending where the next begins at the latest. */
  const settle = <T extends Timed>(items: readonly T[], resize: (item: T, startTime: number, duration: number) => T): Map<string, T> => {
    const placed = items.map((item) => ({ item, ...place(item) })).sort((a, b) => a.startTime - b.startTime);
    return new Map(placed.map(({ item, startTime, duration }, index) => {
      const next = placed[index + 1], after = next && next.item.startTime >= item.startTime + item.duration - 1e-6 ? next.startTime : Infinity;
      return [item.id, resize(item, startTime, Math.max(frame, Math.min(duration, after - startTime)))];
    }));
  };

  const tracks = project.timeline.tracks.map((track) => {
    if (track.id === trackId) return { ...track, clips: track.clips.map((clip) => moved.get(clip.id)!) };
    if (track.locked) return track;
    const free = settle(track.clips.filter((clip) => !moved.has(clip.id)), (clip, startTime, wanted) => {
      const duration = Math.min(wanted, clip.duration + spare(clip));
      return near(duration, clip.duration) ? { ...clip, startTime } : piece(clip, 0, startTime, snap(duration) || frame);
    });
    return { ...track, clips: track.clips.map((clip) => moved.get(clip.id) ?? free.get(clip.id)!) };
  });

  const work: Record<string, unknown> = { ...project };
  for (const field of Object.values(collections)) {
    const items = (project[field] ?? []) as unknown as Timed[];
    if (!items.length) continue;
    const byTrack = new Map<string, Timed[]>();
    for (const item of items) if (!locked.has(item.trackId)) byTrack.set(item.trackId, [...(byTrack.get(item.trackId) ?? []), item]);
    const placed = new Map([...byTrack.values()].flatMap((list) => [...settle(list, (item, startTime, duration) => ({ ...item, startTime, duration }))]));
    work[field] = items.map((item) => placed.get(item.id) ?? item);
  }

  const subtitles = project.timeline.subtitles.flatMap((cue) => moveCue(cue, slotAt, follow));
  const markers = project.timeline.markers.map((marker): Marker => ({ ...marker, time: follow(marker.time) }));
  work.timeline = { ...project.timeline, tracks, subtitles, markers };
  return diffPlan(project, pruneTransitions(work as unknown as Project, project), label);
}

/** A caption follows its words. Words that are no longer in the cut leave the caption. */
function moveCue(cue: Subtitle, slotAt: (time: number) => Slot | undefined, follow: (time: number) => number): Subtitle[] {
  const kept = (start: number, end: number) => {
    const middle = (start + end) / 2, slot = slotAt(middle);
    if (!slot) { const by = follow(middle) - middle; return { startTime: start + by, endTime: end + by }; }
    const at = middle + slot.content;
    if (at < slot.start || at > slot.end) return null;
    return { startTime: Math.max(slot.start, start + slot.content), endTime: Math.min(slot.end, end + slot.content) };
  };
  if (!cue.words?.length) {
    const at = kept(cue.startTime, cue.endTime);
    return at ? [{ ...cue, ...at }] : [];
  }
  const words = cue.words.flatMap((word) => { const at = kept(word.startTime, word.endTime); return at ? [{ ...word, ...at }] : []; });
  if (!words.length) return [];
  const first = cue.words[0], last = cue.words[cue.words.length - 1], all = words.length === cue.words.length;
  return [{
    ...cue, words,
    startTime: Math.max(0, words[0].startTime - (all ? Math.max(0, first.startTime - cue.startTime) : 0)),
    endTime: words[words.length - 1].endTime + (all ? Math.max(0, cue.endTime - last.endTime) : 0),
    ...(all ? {} : { text: words.map((word) => word.text).join(" ") }),
  }];
}
