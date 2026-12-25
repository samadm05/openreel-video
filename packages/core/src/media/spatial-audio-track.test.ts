import { describe, expect, it } from "vitest";
import { isSpatialAudioLogLine, withoutSpatialAudioCopies } from "./spatial-audio-track";

const kept = (...codecs: string[]) => withoutSpatialAudioCopies(codecs, (codec) => codec);

describe("the spatial copy of a phone's sound", () => {
  it("is not counted as another recording", () => {
    expect(kept("mp4a", "apac")).toEqual(["mp4a"]);
  });

  it("leaves real extra tracks alone", () => {
    expect(kept("mp4a", "lpcm", "ac-3")).toEqual(["mp4a", "lpcm", "ac-3"]);
  });

  it("keeps the place of every track that stays, and never leaves a file without sound", () => {
    expect(kept("apac", "mp4a")).toEqual(["apac", "mp4a"]);
    expect(kept("apac")).toEqual(["apac"]);
    expect(kept()).toEqual([]);
  });

  it("is recognised in what FFmpeg prints", () => {
    expect(isSpatialAudioLogLine("  Stream #0:2[0x3](und): Audio: none (apac / 0x63617061), 48000 Hz, 4 channels, 298 kb/s")).toBe(true);
    expect(isSpatialAudioLogLine("  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 191 kb/s (default)")).toBe(false);
  });
});
