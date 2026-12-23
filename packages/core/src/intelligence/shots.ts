import { clamp01, type FrameSample, type ShotAnalysis, type ShotIssue } from "./types";

const median = (values: readonly number[]): number => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** 1 inside [low, high], falling linearly to 0 over `soft` on both sides. */
const band = (value: number, low: number, high: number, soft: number) =>
  value < low ? clamp01(1 - (low - value) / soft) : value > high ? clamp01(1 - (value - high) / soft) : 1;

/** Source seconds shorter than this are merged into a neighbour: too short to be a usable take. */
export const MIN_SHOT_SECONDS = 0.4;

/** Split [0, duration] at the scene boundaries, dropping boundaries that would leave an unusably short piece. */
export function shotRanges(boundaries: readonly number[], duration: number): { start: number; end: number }[] {
  if (!(duration > 0)) return [];
  const cuts: number[] = [];
  for (const time of [...boundaries].filter((t) => Number.isFinite(t) && t > 0 && t < duration).sort((a, b) => a - b))
    if (time - (cuts[cuts.length - 1] ?? 0) >= MIN_SHOT_SECONDS && duration - time >= MIN_SHOT_SECONDS) cuts.push(time);
  const edges = [0, ...cuts, duration];
  return edges.slice(1).map((end, index) => ({ start: edges[index], end }));
}

/**
 * Turn sampled frames and scene boundaries into described shots. Exposure and motion use fixed thresholds;
 * softness is judged against the sharpest shot of the same file, since cameras and codecs differ too much for
 * an absolute limit.
 */
export function buildShots(samples: readonly FrameSample[], boundaries: readonly number[], duration: number): ShotAnalysis[] {
  const ranges = shotRanges(boundaries, duration);
  const grouped = ranges.map((range, index) => {
    const last = index === ranges.length - 1;
    const inside = samples.filter((s) => s.time >= range.start - 1e-6 && (s.time < range.end - 1e-6 || (last && s.time <= range.end + 1e-6)));
    // A boundary sample still shows the neighbouring picture, so motion measured across a cut is not motion.
    const moving = inside.slice(1);
    return {
      range,
      inside,
      luma: median(inside.map((s) => s.luma)),
      contrast: median(inside.map((s) => s.contrast)),
      saturation: median(inside.map((s) => s.saturation)),
      sharpness: median(inside.map((s) => s.sharpness)),
      shadows: median(inside.map((s) => s.shadows)),
      highlights: median(inside.map((s) => s.highlights)),
      motion: median(moving.map((s) => s.motion)),
    };
  });
  const sharpest = Math.max(0, ...grouped.map((g) => g.sharpness));
  return grouped.map(({ range, inside, ...m }) => {
    const issues: ShotIssue[] = [];
    const black = inside.length > 0 && m.shadows > 0.97;
    if (black) issues.push("black");
    else {
      if (m.luma < 0.14) issues.push("dark");
      if (m.luma > 0.86 || m.highlights > 0.35) issues.push("overexposed");
      if (inside.length && m.contrast < 0.05) issues.push("flat");
      if (sharpest > 0.05 && m.sharpness < sharpest * 0.3) issues.push("soft");
    }
    const relativeSharpness = sharpest > 0 ? clamp01(m.sharpness / sharpest) : 0.5;
    const quality = black || !inside.length ? 0 : clamp01(
      0.4 * band(m.luma, 0.22, 0.75, 0.22) + 0.3 * relativeSharpness + 0.15 * clamp01(m.contrast / 0.3) +
      0.1 * clamp01(m.saturation / 0.35) + 0.05 * (1 - clamp01(m.highlights / 0.3)));
    const best = inside.reduce<FrameSample | null>((winner, s) => {
      const score = (x: FrameSample) => x.sharpness * 0.6 + band(x.luma, 0.22, 0.75, 0.22) * 0.4;
      return !winner || score(s) > score(winner) + 1e-9 ? s : winner;
    }, null);
    return {
      start: range.start,
      end: range.end,
      keyTime: best?.time ?? (range.start + range.end) / 2,
      luma: m.luma,
      saturation: m.saturation,
      sharpness: m.sharpness,
      motion: m.motion,
      motionLevel: m.motion < 0.04 ? "still" : m.motion < 0.22 ? "gentle" : "active",
      quality,
      issues,
    };
  });
}
