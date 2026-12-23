import { cropMatters, framingKey, planFraming, type CutFraming, type FirstCutSegment, type SubjectTrack } from "@openreel/core/intelligence";
import type { MediaItem, Project, SubjectDetector, SubjectSample } from "@openreel/core";
import { cutSize, wantsPeople, type CutFinish, type PrepareOptions } from "./first-cut-service";

/** Frames looked at per second of a chosen range. The camera path is smoothed, so more would not be visible. */
const STEP = 0.5;
/** Width of the frames given to the person model, which works at 256 px. */
const FRAME_WIDTH = 512;

export interface PeopleFraming {
  readonly framing: CutFraming;
  /** Ranges that lose part of the picture in this shape, and how many of them are now framed around a person. */
  readonly cropped: number;
  readonly framed: number;
  readonly problem?: string;
}
const NOTHING: PeopleFraming = { framing: new Map(), cropped: 0, framed: 0 };

interface FrameSource { at(time: number): Promise<ImageBitmap | null>; close(): void }

async function openFrames(media: MediaItem): Promise<FrameSource | null> {
  const { mediaBlobOf } = await import("../source-transcripts/transcribe");
  const blob = await mediaBlobOf(media);
  if (!blob) return null;
  if (media.type === "image") return { at: () => createImageBitmap(blob), close: () => undefined };
  const { initializeMediaEngine } = await import("@openreel/core");
  const engine = await initializeMediaEngine();
  const id = `people-${crypto.randomUUID()}`;
  const decoder = await engine.createExportDecoder(id, blob, FRAME_WIDTH);
  if (!decoder) return null;
  return { at: async (time) => { const canvas = await decoder.getFrame(time); return canvas ? createImageBitmap(canvas) : null; }, close: () => engine.disposeExportDecoder(id) };
}

export const sampleTimes = (duration: number): number[] => {
  const count = Math.max(2, Math.ceil(duration / STEP) + 1), last = Math.max(0, duration - 0.05);
  return Array.from({ length: count }, (_, i) => (last * i) / (count - 1));
};

export interface PeopleFramingOptions extends PrepareOptions {
  /** Test seams: the person model and the decoder need a browser. */
  readonly detector?: SubjectDetector | null;
  readonly frames?: (media: MediaItem) => Promise<FrameSource | null>;
}

/**
 * Find people in the ranges a cut uses, so filling a narrower or wider frame does not cut them off. Runs on this device.
 * Shots without a person, and all shots when the person model cannot be loaded, stay centred.
 */
export async function findPeople(project: Project, segments: readonly FirstCutSegment[], frame: { width: number; height: number }, options: PeopleFramingOptions = {}): Promise<PeopleFraming> {
  const media = new Map(project.mediaLibrary.items.map((item) => [item.id, item]));
  const ranges = new Map(segments.filter((s) => { const item = media.get(s.mediaId); return !!item && cropMatters(item.metadata, frame); }).map((s) => [framingKey(s), s]));
  if (!ranges.size) return NOTHING;
  options.onProgress?.(0, "Finding people in the picture");
  const detector = options.detector !== undefined ? options.detector : await (await import("../auto-reframe-subject")).loadPersonDetector(`first-cut-${crypto.randomUUID()}`);
  options.signal?.throwIfAborted();
  if (!detector) return { ...NOTHING, cropped: ranges.size, problem: "The person detector could not be loaded, so shots are cropped around the centre. Check the connection and try again, or move the crop by hand." };

  const tracks = new Map<string, SubjectTrack>();
  const unread = new Set<string>();
  let done = 0;
  try {
    for (const mediaId of new Set([...ranges.values()].map((s) => s.mediaId))) {
      const item = media.get(mediaId)!;
      const source = await (options.frames ?? openFrames)(item).catch(() => null);
      if (!source) { unread.add(item.name); continue; }
      try {
        for (const [key, segment] of [...ranges].filter(([, s]) => s.mediaId === mediaId).sort((a, b) => a[1].sourceStart - b[1].sourceStart)) {
          const samples: SubjectSample[] = [];
          let width = 0, height = 0;
          for (const time of item.type === "image" ? [0] : sampleTimes(segment.sourceEnd - segment.sourceStart)) {
            options.signal?.throwIfAborted();
            const bitmap = await source.at(segment.sourceStart + time);
            if (!bitmap) continue;
            try {
              ({ width, height } = bitmap);
              const subject = await detector(bitmap, segment.sourceStart + time);
              samples.push({ time, subject, source: subject ? "person" : "none" });
            } finally { bitmap.close(); }
          }
          if (samples.length) tracks.set(key, { mediaId, sourceWidth: width, sourceHeight: height, samples });
          options.onProgress?.(++done / ranges.size, "Finding people in the picture");
        }
      } finally { source.close(); }
    }
  } catch (error) {
    options.signal?.throwIfAborted();
    console.warn("[FirstCut] Person detection stopped:", error);
    return { ...NOTHING, cropped: ranges.size, problem: "Finding people in the picture failed, so shots are cropped around the centre. Move the crop by hand where needed." };
  }
  const framing = planFraming(tracks, frame);
  return { framing, cropped: ranges.size, framed: framing.size, ...(unread.size ? { problem: `No people could be looked for in ${[...unread].slice(0, 5).join(", ")}, so those shots are cropped around the centre.` } : {}) };
}

/** The crops for a finish: looks for people only when the finish fills the frame and they are wanted. */
export const framePeople = (project: Project, finish: CutFinish, cuts: readonly { readonly segments: readonly FirstCutSegment[] }[], options: PeopleFramingOptions = {}): Promise<PeopleFraming> =>
  wantsPeople(finish) ? findPeople(project, cuts.flatMap((cut) => cut.segments), cutSize(finish.aspect, project), options) : Promise.resolve(NOTHING);
