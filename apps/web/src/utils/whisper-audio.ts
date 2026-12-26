import { resample } from "@openreel/core/audio/enhance/resample";

/** The rate the speech model listens at. Decoding at this rate is the quickest way to get there with a long recording. */
export const WHISPER_SAMPLE_RATE = 16_000;

/**
 * Mix an AudioBuffer to mono and bring the selected source range to the rate of the speech model. What lies above the
 * new range is filtered out: left in, hiss and traffic would fold down onto the voice and cost words.
 */
export function audioBufferToWhisperSamples(
  audioBuffer: AudioBuffer,
  startTime = 0,
  endTime = audioBuffer.duration,
): Float32Array {
  const { sampleRate, length, numberOfChannels } = audioBuffer;
  const from = Math.max(0, Math.min(length, Math.floor(startTime * sampleRate)));
  const to = Math.max(from, Math.min(length, Math.ceil(endTime * sampleRate)));
  const mono = new Float32Array(to - from);
  for (let c = 0; c < numberOfChannels; c++) {
    const channel = audioBuffer.getChannelData(c);
    for (let i = from; i < to; i++) mono[i - from] += channel[i] / numberOfChannels;
  }
  return resample(mono, sampleRate, WHISPER_SAMPLE_RATE);
}
