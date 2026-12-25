import { describe, it, expect } from "vitest";
import { parseAudioStreams } from "../src/main/sidecar/probe-streams";
import { parseFfmpegProbe } from "../src/main/ingest/probe-media";

const SAMPLE = `
Input #0, mov,mp4,m4a, from 'in.mp4':
  Duration: 00:00:42.00, start: 0.000000, bitrate: 1200 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p, 1920x1080, 30 fps
  Stream #0:1[0x2](eng): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 128 kb/s
  Stream #0:2(jpn): Audio: ac3, 48000 Hz, 5.1, 384 kb/s
  Stream #0:3: Audio: mp3, 44100 Hz, mono, 96 kb/s
`;

const IPHONE = `
Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'IMG_0001.MOV':
  Duration: 00:00:04.90, start: 0.000000, bitrate: 53173 kb/s
  Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67), 3840x2160, 52000 kb/s, 60 fps
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 191 kb/s (default)
  Stream #0:2[0x3](und): Audio: none (apac / 0x63617061), 48000 Hz, 4 channels, 298 kb/s
`;

describe("an iPhone recording with Spatial Audio", () => {
  it("has one sound track: the spatial copy cannot be decoded", () => {
    expect(parseAudioStreams(IPHONE)).toEqual([{ index: 1, codec: "aac", channels: 2, sampleRate: 48000 }]);
    expect(parseFfmpegProbe(IPHONE).audioStreams).toEqual([{ codec: "aac", channels: 2, sampleRate: 48000 }]);
  });
});

describe("parseAudioStreams", () => {
  it("extracts only audio streams with index/codec/channels/sampleRate/language", () => {
    const streams = parseAudioStreams(SAMPLE);
    expect(streams).toEqual([
      { index: 1, codec: "aac", channels: 2, sampleRate: 48000, language: "eng" },
      { index: 2, codec: "ac3", channels: 6, sampleRate: 48000, language: "jpn" },
      { index: 3, codec: "mp3", channels: 1, sampleRate: 44100 },
    ]);
  });

});
