/**
 * Band-limited resampler (Kaiser-windowed sinc, tabulated kernel). Used to bring a clip to the 48 kHz the speech
 * model runs at and back to the source rate, so the enhanced audio lines up sample for sample with the original.
 */

const ZERO_CROSSINGS = 20;
const TABLE_STEPS = 256;
const KAISER_BETA = 9;

function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  const q = (x * x) / 4;
  for (let k = 1; k < 60; k += 1) {
    term *= q / (k * k);
    sum += term;
    if (term < 1e-14 * sum) break;
  }
  return sum;
}

const kernelCache = new Map<number, Float64Array>();

/** Kernel samples h(u) for u in [0, ZERO_CROSSINGS] (zero crossings of the cutoff-scaled sinc), TABLE_STEPS per unit. */
function kernelTable(): Float64Array {
  const cached = kernelCache.get(0);
  if (cached) return cached;
  const size = ZERO_CROSSINGS * TABLE_STEPS + 2;
  const table = new Float64Array(size);
  const norm = besselI0(KAISER_BETA);
  for (let i = 0; i < size; i += 1) {
    const u = i / TABLE_STEPS;
    const sinc = u === 0 ? 1 : Math.sin(Math.PI * u) / (Math.PI * u);
    const r = u / ZERO_CROSSINGS;
    const win = r >= 1 ? 0 : besselI0(KAISER_BETA * Math.sqrt(1 - r * r)) / norm;
    table[i] = sinc * win;
  }
  kernelCache.set(0, table);
  return table;
}

const greatestCommonDivisor = (a: number, b: number): number => (b ? greatestCommonDivisor(b, a % b) : a);

/** Weights of the input samples around a position `offset` after one of them, from the sample `before` it on. */
function kernelAt(offset: number, before: number, cutoff: number, support: number): Float64Array {
  const table = kernelTable();
  const weights = new Float64Array(Math.floor(offset + support) - before + 1);
  for (let i = 0; i < weights.length; i += 1) {
    const pos = Math.abs(before + i - offset) * cutoff * TABLE_STEPS;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    weights[i] = table[i0] * (1 - frac) + table[i0 + 1] * frac;
  }
  return weights;
}

/** Output length for converting `length` samples from one rate to another (rounded, never below 1 for non-empty input). */
export function resampledLength(length: number, from: number, to: number): number {
  if (length <= 0) return 0;
  if (from === to) return length;
  return Math.max(1, Math.round((length * to) / from));
}

/**
 * Resamples `input` from `from` Hz to `to` Hz. Content above the lower Nyquist is removed (with a small guard band
 * when downsampling). Same rate returns the input itself. `outLength` forces an exact output length.
 */
export function resample(input: Float32Array, from: number, to: number, outLength = resampledLength(input.length, from, to)): Float32Array {
  if (from === to && outLength === input.length) return input;
  const out = new Float32Array(outLength);
  if (input.length === 0 || outLength === 0) return out;
  // Cutoff relative to the INPUT rate: below 1 when downsampling (anti-alias), 1 when upsampling.
  const cutoff = Math.min(1, to / from) * 0.98;
  const support = ZERO_CROSSINGS / cutoff;
  const n = input.length;
  // Whole rates come back to the same position between two input samples again and again, so its weights are kept.
  const divisor = Number.isInteger(from) && Number.isInteger(to) ? greatestCommonDivisor(from, to) : 0;
  const steps = divisor ? to / divisor : 0;
  const kept: Float64Array[] | null = steps > 0 && steps <= 1024 ? [] : null;
  for (let j = 0; j < outLength; j += 1) {
    const travelled = divisor ? j * (from / divisor) : 0;
    const phase = divisor ? travelled % steps : 0;
    const centre = divisor ? (travelled - phase) / steps : Math.floor((j * from) / to);
    const offset = divisor ? phase / steps : (j * from) / to - centre;
    const before = Math.ceil(offset - support);
    const weights = kept ? (kept[phase] ??= kernelAt(offset, before, cutoff, support)) : kernelAt(offset, before, cutoff, support);
    const start = centre + before;
    const end = Math.min(weights.length, n - start);
    let acc = 0;
    for (let i = Math.max(0, -start); i < end; i += 1) acc += input[start + i] * weights[i];
    out[j] = acc * cutoff;
  }
  return out;
}
