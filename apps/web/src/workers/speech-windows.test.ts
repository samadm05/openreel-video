import { describe, expect, it } from "vitest";
import { middlePause, soundTrimmer, speechWindows } from "./speech-windows";

const RATE = 1000;
/** Sound (a tone) in the given seconds, near silence elsewhere. */
function recording(seconds: number, sound: Array<[number, number]>, noise = 0): Float32Array {
  const samples = new Float32Array(seconds * RATE);
  for (let i = 0; i < samples.length; i++) {
    const t = i / RATE;
    samples[i] = noise * Math.sin(i * 1.7) + (sound.some(([a, b]) => t >= a && t < b) ? 0.3 * Math.sin(i * 0.9) : 0);
  }
  return samples;
}
const seconds = (samples: Float32Array) => speechWindows(samples, RATE).map(({ start, end }) => [start / RATE, end / RATE]);
/** Ten seconds of talking, half a second of breath, over and over. */
const talk = (until: number): Array<[number, number]> => Array.from({ length: Math.ceil(until / 10.5) }, (_, i) => [i * 10.5, Math.min(until, i * 10.5 + 10)]);

describe("speechWindows", () => {
  it("keeps a short recording whole and leaves out the silence around it", () => {
    const [[start, end], ...rest] = seconds(recording(20, [[3, 9], [9.8, 15]]));
    expect(rest).toEqual([]);
    expect(start).toBeCloseTo(2.7, 1);
    expect(end).toBeCloseTo(15.3, 1);
  });

  it("cuts a long recording in the pauses, covers all of it once and never exceeds what the model can hear", () => {
    for (const noise of [0, 0.01]) {
      const pieces = seconds(recording(120, talk(120), noise));
      expect(pieces.length).toBeGreaterThan(4);
      pieces.forEach(([start, end], i) => {
        expect(end - start).toBeLessThanOrEqual(29);
        if (i > 0) {
          expect(start).toBe(pieces[i - 1][1]);
          expect(start % 10.5, `cut at ${start} s`).toBeGreaterThan(9.95);
        }
      });
      expect(pieces[0][0]).toBe(0);
      expect(pieces.at(-1)![1]).toBeGreaterThan(119);
    }
  });

  it("leaves long silences out", () => {
    const pieces = seconds(recording(60, [[1, 8], [40, 50]]));
    expect(pieces).toHaveLength(2);
    expect(pieces[0][1]).toBeLessThan(8.5);
    expect(pieces[1][0]).toBeGreaterThan(39.5);
  });

  it("finds nothing in a silent or empty recording", () => {
    expect(speechWindows(new Float32Array(RATE * 30), RATE)).toEqual([]);
    expect(speechWindows(new Float32Array(0), RATE)).toEqual([]);
  });

  it("still cuts sound that never pauses", () => {
    const pieces = seconds(recording(100, [[0, 100]]));
    expect(pieces.every(([start, end]) => end - start <= 29)).toBe(true);
    expect(pieces.at(-1)![1]).toBe(100);
  });
});

it("middlePause cuts in the quietest moment of the middle half", () => {
  expect(middlePause(recording(20, [[0, 2], [3, 11.5], [12.5, 20]], 0.01), RATE) / RATE).toBeCloseTo(12.4, 0);
  const steady = middlePause(recording(20, [[0, 20]]), RATE) / RATE;
  expect(steady).toBeGreaterThanOrEqual(5);
  expect(steady).toBeLessThanOrEqual(15.1);
});

describe("soundTrimmer", () => {
  const samples = recording(10, [[1, 2], [3, 3.4], [3.5, 4], [4.6, 4.7]], 0.001);
  const trim = soundTrimmer(samples, RATE);

  it("moves the edges of a word out of the pause around it", () => {
    const [start, end] = trim(2.2, 4.3);
    expect(start).toBeCloseTo(3, 1);
    expect(end).toBeCloseTo(4, 1);
  });
  it("drops what is left of the neighbouring word, and keeps a short stop inside a word", () => {
    const [start, end] = trim(1.95, 4.65);
    expect(start).toBeCloseTo(3, 1);
    expect(end).toBeCloseTo(4, 1);
  });
  it("leaves a word alone when it is loud throughout or nothing is heard", () => {
    expect(trim(1.2, 1.6)).toEqual([1.2, 1.6]);
    expect(trim(7, 8)).toEqual([7, 8]);
  });
  it("gives a word the time it can take when the pause before it is as loud as the voice", () => {
    const street = soundTrimmer(recording(12, [[0, 12]]), RATE);
    const [start, end] = street(1, 9, 2);
    expect(end).toBe(9);
    expect(start).toBeCloseTo(8.64, 2);
    // A slow word is not cut short, and without the letters nothing is assumed.
    expect(street(3, 4.1, 7)).toEqual([3, 4.1]);
    expect(street(1, 9)).toEqual([1, 9]);
  });
  it("puts the last word where the sound is, since the pause may be behind it", () => {
    const samples = recording(12, [[2, 2.5]], 0.1);
    expect(soundTrimmer(samples, RATE)(2, 6, 4, true)).toEqual([2, 2.52]);
    expect(soundTrimmer(samples, RATE)(2, 6, 4, false)[1]).toBe(6);
  });
});
