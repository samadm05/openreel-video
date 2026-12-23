import { buildTranscript, type Transcript } from "../captions/transcript";
import type { MediaItem, Project } from "../types/project";
import type { Subtitle } from "../types/timeline";
import type { FootageEntry } from "./footage-search";
import { MEDIA_ANALYSIS_VERSION, type FootageNote, type MediaAnalysis, type ShotAnalysis } from "./types";

/** Synthetic fixtures for the intelligence tests. No real media. */
export const solid = (width: number, height: number, rgb: [number, number, number]) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([...rgb, 255], i * 4);
  return { data, width, height };
};
export const checker = (width: number, height: number, size: number, low = 40, high = 215) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const value = (Math.floor(x / size) + Math.floor(y / size)) % 2 ? high : low;
    data.set([value, value, value, 255], (y * width + x) * 4);
  }
  return { data, width, height };
};

export const shot = (start: number, end: number, change: Partial<ShotAnalysis> = {}): ShotAnalysis => ({
  start, end, keyTime: (start + end) / 2, luma: 0.5, saturation: 0.3, sharpness: 0.5, motion: 0.1, motionLevel: "gentle", quality: 0.75, issues: [], ...change,
});
export const note = (start: number, end: number, text: string, tags: string[] = []): FootageNote => ({ id: `n-${start}-${text.length}`, start, end, text, tags, origin: "ai", createdAt: 1 });

export const analysis = (duration: number, change: Partial<MediaAnalysis> = {}): MediaAnalysis => ({
  version: MEDIA_ANALYSIS_VERSION, mediaHash: "hash", mediaType: "video", duration, createdAt: 1, shots: [shot(0, duration)], audio: null, notes: [], ...change,
});

/** Sentences spoken back to back, `rate` seconds a word, with a pause after each. */
export function speak(sentences: readonly string[], options: { start?: number; rate?: number; pause?: number } = {}): { cues: Subtitle[]; transcript: Transcript; end: number } {
  const rate = options.rate ?? 0.3, pause = options.pause ?? 0.4;
  let at = options.start ?? 0;
  const cues = sentences.map((text, index): Subtitle => {
    const words = text.split(" ").map((word) => { const startTime = at; at += rate; return { text: word, startTime, endTime: at }; });
    const cue = { id: `c${index}`, text, startTime: words[0].startTime, endTime: at, words };
    at += pause;
    return cue;
  });
  return { cues, transcript: buildTranscript(cues), end: at };
}

export const entry = (mediaId: string, duration: number, change: Partial<FootageEntry> = {}): FootageEntry =>
  ({ mediaId, mediaName: `${mediaId}.mp4`, mediaType: "video", duration, analysis: analysis(duration), transcript: null, ...change });

export const media = (id: string, duration: number, type: MediaItem["type"] = "video", name = `${id}.mp4`): MediaItem => ({
  id, name, type, fileHandle: null, blob: null, thumbnailUrl: null, waveformData: null,
  metadata: { duration, width: 1920, height: 1080, frameRate: 30, codec: "h264", sampleRate: 48000, channels: 2, fileSize: 1 },
} as MediaItem);

export const project = (items: MediaItem[]): Project => ({
  id: "p", name: "Project", createdAt: 1, modifiedAt: 1,
  settings: { width: 1920, height: 1080, frameRate: 30, sampleRate: 48000, channels: 2 },
  mediaLibrary: { items },
  timeline: {
    tracks: [{ id: "t1", type: "video", name: "Video 1", clips: [], transitions: [], locked: false, hidden: false, muted: false, solo: false }],
    subtitles: [], duration: 0, markers: [],
  },
});
