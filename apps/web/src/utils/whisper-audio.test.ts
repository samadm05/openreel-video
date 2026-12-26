import { describe, expect, it } from "vitest";
import { audioBufferToWhisperSamples } from "./whisper-audio";

function fakeAudioBuffer(channels: number[][], sampleRate: number): AudioBuffer {
  return {
    sampleRate,
    length: channels[0].length,
    duration: channels[0].length / sampleRate,
    numberOfChannels: channels.length,
    getChannelData: (index: number) => new Float32Array(channels[index]),
  } as AudioBuffer;
}

describe("audioBufferToWhisperSamples", () => {
  it("mixes channels to mono", () => {
    const samples = audioBufferToWhisperSamples(
      fakeAudioBuffer(
        [new Array(16_000).fill(1), new Array(16_000).fill(-0.5)],
        16_000,
      ),
    );
    expect(samples).toHaveLength(16_000);
    expect(samples[100]).toBeCloseTo(0.25);
  });

  it("resamples and crops the source range", () => {
    const samples = audioBufferToWhisperSamples(
      fakeAudioBuffer([new Array(48_000).fill(0.5)], 48_000),
      0.25,
      0.75,
    );
    expect(samples).toHaveLength(8_000);
    expect(samples[4_000]).toBeCloseTo(0.5);
  });

  it("keeps the voice and leaves out what the new rate cannot hold, instead of folding it onto the voice", () => {
    const tone = (hertz: number, rate: number) => Array.from({ length: rate }, (_, i) => Math.sin((2 * Math.PI * hertz * i) / rate));
    const level = (hertz: number, rate: number) => {
      const samples = audioBufferToWhisperSamples(fakeAudioBuffer([tone(hertz, rate)], rate)).subarray(1_000, 15_000);
      return Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
    };
    for (const rate of [44_100, 48_000]) {
      expect(level(1_000, rate)).toBeCloseTo(Math.SQRT1_2, 2);
      // Without a filter this hiss comes back as a loud 4 kHz tone.
      expect(level(12_000, rate)).toBeLessThan(0.001);
    }
  });
});
