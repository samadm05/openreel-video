import { reviewTimeline } from "@openreel/agent/timeline-review";
import type { Clip, Project } from "@openreel/core";

const LISTED = 25;
export const seconds = (value: number) => Math.round(value * 1000) / 1000;
const range = (clip: Clip) => `${seconds(clip.startTime)} to ${seconds(clip.startTime + clip.duration)} s`;

/** Clips whose picture has another shape than the frame and is shown whole, with bars beside it. */
export function barredClips(project: Project): string[] {
  const frame = project.settings.width / project.settings.height;
  return project.timeline.tracks.filter((track) => track.type === "video" || track.type === "image").flatMap((track) => track.clips).filter((clip) => {
    const size = project.mediaLibrary.items.find((item) => item.id === clip.mediaId)?.metadata;
    const fit = clip.transform?.fitMode ?? "none", scale = clip.transform?.scale;
    if (!size?.width || !size.height || (fit !== "none" && fit !== "contain")) return false;
    // Someone who scaled or animated a clip decided how it sits in the frame.
    if ((scale && (scale.x !== 1 || scale.y !== 1)) || clip.keyframes.some((key) => key.property.startsWith("scale"))) return false;
    return Math.abs(size.width / size.height / frame - 1) > 0.02;
  }).map((clip) => clip.id);
}

export function barsNote(project: Project): string {
  const count = barredClips(project).length;
  return count ? ` ${count === 1 ? "One clip has" : `${count} clips have`} a different shape than the ${project.settings.width}x${project.settings.height} frame and show${count === 1 ? "s" : ""} black bars. Use reframe_clips to fill the frame.` : "";
}

/** Clips that run over the one before them on the same track, by clip ID, in seconds. Only one of the two can be seen or heard. */
export function overlaps(project: Project): Map<string, { by: number; text: string }> {
  const found = new Map<string, { by: number; text: string }>();
  for (const track of project.timeline.tracks) {
    let last: Clip | undefined;
    for (const clip of [...track.clips].sort((a, b) => a.startTime - b.startTime)) {
      const by = last ? last.startTime + last.duration - clip.startTime : 0;
      if (last && by > 0.5 / (project.settings.frameRate || 30)) found.set(clip.id, { by, text: `Two clips on ${track.name} would overlap by ${seconds(by)} s: one from ${range(last)} and the next from ${range(clip)}.` });
      if (!last || by < clip.duration) last = clip;
    }
  }
  return found;
}

/** Stretches without a picture that an edit has just made, also when a title or caption still runs over them. */
export function emptyNote(before: Project, after: Project): string {
  const holes = (project: Project) => reviewTimeline(project, 0, 0).findings.filter((finding) => finding.reason === "picture-gap" || finding.reason === "text-without-picture");
  const old = holes(before);
  const fresh = holes(after).filter((hole) => !old.some((item) => item.start <= hole.start + 1e-3 && item.end >= hole.end - 1e-3));
  return fresh.length ? ` There is now no picture from ${fresh.slice(0, 3).map((hole) => `${seconds(hole.start)} to ${seconds(hole.end)} s`).join(" and from ")}.` : "";
}

/** What a clip edit left on the timeline, so the model reports what happened and not what it expected. */
export function clipReport(tool: string, clipId: string, before: Project, after: Project): { summary: string; data?: object } | null {
  const find = (project: Project) => project.timeline.tracks.flatMap((track) => track.clips.map((clip) => ({ clip, track }))).find((item) => item.clip.id === clipId);
  const old = find(before), now = find(after);
  if (now) return { summary: `The clip now runs from ${range(now.clip)} on ${now.track.name}.${emptyNote(before, after)}`, data: { clipId, trackId: now.track.id, startTime: now.clip.startTime, endTime: now.clip.startTime + now.clip.duration, inPoint: now.clip.inPoint, outPoint: now.clip.outPoint } };
  if (!old || tool !== "remove_clip") return null;
  const rest = after.timeline.tracks.find((track) => track.id === old.track.id)?.clips.filter((clip) => clip.startTime >= old.clip.startTime - 1e-3).sort((a, b) => a.startTime - b.startTime) ?? [];
  const next = rest[0];
  if (!next) return { summary: `Removed the clip from ${range(old.clip)} on ${old.track.name}, so the timeline is ${seconds(after.timeline.duration)} s long.` };
  const gap = next.startTime - old.clip.startTime > 1e-3;
  return {
    summary: `Removed the clip from ${range(old.clip)} on ${old.track.name}, so the timeline is ${seconds(after.timeline.duration)} s long. ${gap ? `That stretch is now empty: the next clip still starts at ${seconds(next.startTime)} s.` : `The next clip now starts at ${seconds(next.startTime)} s.`}`,
    data: { trackId: old.track.id, nextClipId: next.id, nextStartTime: next.startTime, gapLeft: gap },
  };
}

/** The tracks of the open sequence with what is on them, so a model has every ID it needs after one call. */
export function trackOverview(project: Project) {
  return project.timeline.tracks.map((track, index) => {
    const span = (item: { startTime: number; duration: number }) => ({ startTime: item.startTime, endTime: item.startTime + item.duration });
    const clips = [
      ...track.clips.map((clip) => ({ clipId: clip.id, name: project.mediaLibrary.items.find((item) => item.id === clip.mediaId)?.name, ...span(clip) })),
      ...(project.textClips ?? []).filter((text) => text.trackId === track.id).map((text) => ({ clipId: text.id, text: text.text.slice(0, 80), ...span(text) })),
    ].sort((a, b) => a.startTime - b.startTime);
    return {
      trackId: track.id, index, type: track.type, name: track.name,
      ...(track.locked ? { locked: true } : {}), ...(track.hidden ? { hidden: true } : {}), ...(track.muted ? { muted: true } : {}),
      clips: clips.slice(0, LISTED), ...(clips.length > LISTED ? { moreClips: clips.length - LISTED } : {}),
    };
  });
}
