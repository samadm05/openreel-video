import { findMainTrack } from "../editing/premiere-edits";
import { planRetimeClips, type SourceRange } from "../editing/retime-track";
import type { TimelineToolPlan } from "../editing/timeline-tool-edit";
import type { Project } from "../types";

interface Span { readonly start: number; readonly end: number }
/** What is known about a source: a longer clip must not run into another word or another shot. */
export interface SourceLimits { readonly words?: readonly Span[]; readonly shots?: readonly Span[] }
export interface SoftenedCuts { readonly plan: TimelineToolPlan; readonly longer: number; readonly clips: number; readonly cutaways: number }

/** Air kept between a longer clip and the next spoken word. */
const WORD_GAP = 0.05;
/** Extra footage before a clip, as a share of what it gets after: a late start feels slow, a late end feels calm. */
const BEFORE = 0.5;

/**
 * Make a cut calmer without choosing other moments: clips on the main track get up to `seconds` more of their own
 * source, cutaways stay up that much longer, and everything else moves along. A clip never grows into words that
 * were left out, into the next shot, or into footage that its neighbour already shows. The opening stays immediate.
 */
export function planSofterCuts(project: Project, sources: ReadonlyMap<string, SourceLimits>, seconds: number): SoftenedCuts {
  const track = findMainTrack(project, "video");
  if (!track?.clips.length) throw new Error("There are no cuts to soften on the main video track.");
  const media = new Map(project.mediaLibrary.items.map((item) => [item.id, item]));
  const clips = [...track.clips].sort((a, b) => a.startTime - b.startTime);
  const ranges = new Map<string, SourceRange>();
  clips.forEach((clip, index) => {
    if (clip.speedKeyframes?.length || clip.freezeFrames?.length || clip.reversed) return;
    const rate = Math.abs(clip.speed ?? 1), wanted = seconds * rate, item = media.get(clip.mediaId);
    if (item?.type === "image") { ranges.set(clip.id, { inPoint: clip.inPoint, outPoint: clip.outPoint + wanted }); return; }
    const { words = [], shots = [] } = sources.get(clip.mediaId) ?? {};
    const shot = shots.find((s) => s.start <= clip.inPoint + 0.1 && s.end >= clip.outPoint - 0.1);
    let from = Math.max(0, shot?.start ?? 0), to = Math.min(item?.metadata.duration || clip.outPoint, shot?.end ?? Infinity);
    const middle = (word: Span) => (word.start + word.end) / 2;
    if (clip.volume > 0) for (const word of words) {
      if (middle(word) < clip.inPoint) from = Math.max(from, word.end + WORD_GAP);
      if (middle(word) > clip.outPoint) to = Math.min(to, word.start - WORD_GAP);
    }
    for (const other of clips) {
      if (other === clip || other.mediaId !== clip.mediaId) continue;
      // Two clips on either side of a pause share it.
      if (other.outPoint <= clip.inPoint + 1e-6) from = Math.max(from, (other.outPoint + clip.inPoint) / 2);
      if (other.inPoint >= clip.outPoint - 1e-6) to = Math.min(to, (other.inPoint + clip.outPoint) / 2);
    }
    const inPoint = index ? Math.min(clip.inPoint, Math.max(from, clip.inPoint - wanted * BEFORE)) : clip.inPoint;
    const outPoint = Math.max(clip.outPoint, Math.min(to, clip.outPoint + wanted));
    if (outPoint - inPoint - (clip.outPoint - clip.inPoint) > 0.5 / (project.settings.frameRate || 30)) ranges.set(clip.id, { inPoint, outPoint });
  });

  const main = new Set(clips.map((clip) => clip.id));
  const hold = new Map(project.timeline.tracks.filter((other) => other.id !== track.id && !other.locked && other.type === "video")
    .flatMap((other) => other.clips).filter((clip) => !main.has(clip.id)).map((clip) => {
      const { shots = [] } = sources.get(clip.mediaId) ?? {};
      const shot = shots.find((s) => s.start <= clip.inPoint + 0.1 && s.end >= clip.outPoint - 0.1);
      return [clip.id, Math.max(0, Math.min(seconds, ((shot?.end ?? Infinity) - clip.outPoint) / Math.abs(clip.speed ?? 1)))] as const;
    }));
  if (!ranges.size && ![...hold.values()].some((value) => value > 0)) throw new Error("The clips already show all the footage they can without running into other words or shots.");
  const plan = planRetimeClips(project, track.id, ranges, "Soften cuts", hold);
  return { plan, longer: ranges.size, clips: clips.length, cutaways: [...hold.values()].filter((value) => value > 0).length };
}
