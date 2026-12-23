import type { FrameLike } from "../media/scene-detection";
import { clamp01, type FrameMetrics } from "./types";

const lumaAt = (data: ArrayLike<number>, offset: number) =>
  (0.2126 * data[offset] + 0.7152 * data[offset + 1] + 0.0722 * data[offset + 2]) / 255;

/** Measure one small RGBA frame. Deterministic and allocation-light, meant for ~160 px wide analysis frames. */
export function measureFrame(frame: FrameLike): FrameMetrics {
  const { data, width, height } = frame;
  const count = width * height;
  if (count === 0) return { luma: 0, contrast: 0, saturation: 0, sharpness: 0, shadows: 1, highlights: 0 };
  const luma = new Float32Array(count);
  let sum = 0;
  let squares = 0;
  let saturation = 0;
  let shadows = 0;
  let highlights = 0;
  for (let i = 0; i < count; i++) {
    const offset = i * 4;
    const y = lumaAt(data, offset);
    luma[i] = y;
    sum += y;
    squares += y * y;
    const max = Math.max(data[offset], data[offset + 1], data[offset + 2]);
    const min = Math.min(data[offset], data[offset + 1], data[offset + 2]);
    if (max > 0) saturation += (max - min) / max;
    if (y < 0.04) shadows++;
    else if (y > 0.97) highlights++;
  }
  const mean = sum / count;
  const deviation = Math.sqrt(Math.max(0, squares / count - mean * mean));
  // Detail: mean absolute Laplacian, normalised by contrast so a low-contrast shot is not called soft.
  let detail = 0;
  let inner = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      detail += Math.abs(4 * luma[i] - luma[i - 1] - luma[i + 1] - luma[i - width] - luma[i + width]);
      inner++;
    }
  }
  const sharpness = inner && deviation > 0.004 ? clamp01(detail / inner / (deviation * 1.6)) : 0;
  return {
    luma: mean,
    contrast: clamp01(deviation * 2),
    saturation: saturation / count,
    sharpness,
    shadows: shadows / count,
    highlights: highlights / count,
  };
}

/** Mean absolute luma change between two frames of the same size, 0..1. */
export function frameDifference(a: FrameLike, b: FrameLike): number {
  if (a.width !== b.width || a.height !== b.height) return 1;
  const count = a.width * a.height;
  if (!count) return 0;
  let total = 0;
  for (let i = 0; i < count; i++) total += Math.abs(lumaAt(a.data, i * 4) - lumaAt(b.data, i * 4));
  return total / count;
}
