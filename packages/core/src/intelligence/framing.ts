import { buildReframeKeyframes, positionForFocus, subjectFocus, type FocusPoint, type SubjectSample } from "../ai/subject-reframe";
import type { Clip } from "../types/timeline";
import type { FirstCutSegment } from "./first-cut";

/** Where a person was found while one source range plays. Sample times count from the start of the range. */
export interface SubjectTrack {
  readonly mediaId: string;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly samples: readonly SubjectSample[];
}

/** Where the crop looks during a range. One point is a steady crop; several are a camera move. */
export interface SegmentFraming {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly path: readonly FocusPoint[];
}
export type CutFraming = ReadonlyMap<string, SegmentFraming>;

interface Size { readonly width: number; readonly height: number }

export const framingKey = (segment: Pick<FirstCutSegment, "mediaId" | "sourceStart" | "sourceEnd">): string =>
  `${segment.mediaId}|${segment.sourceStart.toFixed(3)}|${segment.sourceEnd.toFixed(3)}`;

/** Share of the source width and height that stays visible when it fills the frame. */
const visibleShare = (source: Size, frame: Size): { x: number; y: number } => {
  const scale = Math.max(frame.width / source.width, frame.height / source.height);
  return { x: frame.width / (source.width * scale), y: frame.height / (source.height * scale) };
};

/** Whether filling the frame cuts away enough of the picture for the choice of crop to matter. */
export const cropMatters = (source: Size, frame: Size): boolean => {
  if (!(source.width > 0 && source.height > 0)) return false;
  const share = visibleShare(source, frame);
  return Math.min(share.x, share.y) < 0.95;
};

/** Below this share of frames with a person, a detection is more likely noise than a subject. */
const MIN_FOUND = 0.4;

const quantile = (sorted: readonly number[], q: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * q)))];
const ordered = (values: readonly number[]) => [...values].sort((a, b) => a - b);

/** The middle of the positions when they stay close enough together for one crop to hold them all, otherwise null. */
function steadyPoint(samples: readonly SubjectSample[], share: { x: number; y: number }): FocusPoint | null {
  const points = samples.flatMap((sample) => (sample.subject ? [subjectFocus(sample.subject)] : []));
  if (!points.length) return null;
  const xs = ordered(points.map((p) => p.x)), ys = ordered(points.map((p) => p.y));
  const still = (values: number[], visible: number) => visible > 0.99 || quantile(values, 0.9) - quantile(values, 0.1) <= Math.max(0.04, visible * 0.25);
  return still(xs, share.x) && still(ys, share.y) ? { time: 0, x: quantile(xs, 0.5), y: quantile(ys, 0.5) } : null;
}

/** How far around each moment the camera path is averaged, in seconds. */
const SMOOTHING = 1;

/**
 * A camera move that keeps up with the person. The whole range is known, so each point is averaged over what comes
 * before and after it: smooth, without the lag a live camera would have.
 */
function cameraPath(samples: readonly SubjectSample[]): FocusPoint[] {
  const seen = samples.flatMap((sample) => (sample.subject ? [{ time: sample.time, ...subjectFocus(sample.subject) }] : []));
  // A single stray detection between two that agree is noise.
  const middle = (a: number, b: number, c: number) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
  const steady = seen.map((p, i) => {
    const before = seen[i - 1], after = seen[i + 1];
    return before && after ? { time: p.time, x: middle(before.x, p.x, after.x), y: middle(before.y, p.y, after.y) } : p;
  });
  return samples.map(({ time }) => {
    let weight = 0, x = 0, y = 0;
    for (const p of steady) {
      const w = Math.max(0, 1 - Math.abs(p.time - time) / SMOOTHING);
      weight += w; x += w * p.x; y += w * p.y;
    }
    if (weight > 0) return { time, x: x / weight, y: y / weight };
    const nearest = steady.reduce((best, p) => (Math.abs(p.time - time) < Math.abs(best.time - time) ? p : best));
    return { time, x: nearest.x, y: nearest.y };
  });
}

/**
 * Decide the crop for every range. A person who stays in place gets one steady crop, shared by all ranges of the same
 * recording, so the picture does not shift at every cut between two sentences. Someone who moves is followed.
 * Ranges without a person are left out, which keeps them centred.
 */
export function planFraming(tracks: ReadonlyMap<string, SubjectTrack>, frame: Size): Map<string, SegmentFraming> {
  const found = [...tracks].filter(([, track]) => {
    const hits = track.samples.filter((sample) => sample.subject).length;
    return hits > 0 && hits / track.samples.length >= MIN_FOUND && cropMatters({ width: track.sourceWidth, height: track.sourceHeight }, frame);
  });
  const out = new Map<string, SegmentFraming>();
  for (const mediaId of new Set(found.map(([, track]) => track.mediaId))) {
    const ranges = found.filter(([, track]) => track.mediaId === mediaId);
    const { sourceWidth, sourceHeight } = ranges[0][1];
    const share = visibleShare({ width: sourceWidth, height: sourceHeight }, frame);
    const shared = steadyPoint(ranges.flatMap(([, track]) => track.samples), share);
    for (const [key, track] of ranges) {
      const point = shared ?? steadyPoint(track.samples, share);
      out.set(key, { sourceWidth, sourceHeight, path: point ? [point] : cameraPath(track.samples) });
    }
  }
  return out;
}

/** Apply a crop to a clip that fills the frame. A steady crop is a position; a camera move is position keyframes. */
export function frameClip(clip: Clip, framing: SegmentFraming | undefined, frame: Size): Clip {
  if (!framing?.path.length) return clip;
  const geometry = { sourceWidth: framing.sourceWidth, sourceHeight: framing.sourceHeight, projectWidth: frame.width, projectHeight: frame.height, fitMode: "cover" as const };
  if (framing.path.length === 1) {
    const { x, y } = positionForFocus(framing.path[0], geometry);
    return { ...clip, transform: { ...clip.transform, position: { x: x || 0, y: y || 0 } } };
  }
  // A clip that already fills the frame needs no scale, and a scale keyframe would get in the way of zooming by hand.
  const keyframes = buildReframeKeyframes(clip.id, framing.path, geometry).filter((k) => !k.property.startsWith("scale."));
  return { ...clip, keyframes };
}
