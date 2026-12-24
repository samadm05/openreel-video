import type { Clip, Project } from "@openreel/core";

const LISTED = 25;
const seconds = (value: number) => Math.round(value * 1000) / 1000;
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

/** What a clip edit left on the timeline, so the model reports what happened and not what it expected. */
export function clipReport(tool: string, clipId: string, before: Project, after: Project): { summary: string; data?: object } | null {
  const find = (project: Project) => project.timeline.tracks.flatMap((track) => track.clips.map((clip) => ({ clip, track }))).find((item) => item.clip.id === clipId);
  const old = find(before), now = find(after);
  if (now) return { summary: `The clip now runs from ${range(now.clip)} on ${now.track.name}.`, data: { clipId, trackId: now.track.id, startTime: now.clip.startTime, endTime: now.clip.startTime + now.clip.duration, inPoint: now.clip.inPoint, outPoint: now.clip.outPoint } };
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
