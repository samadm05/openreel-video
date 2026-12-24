import { beforeEach, describe, expect, it, vi } from "vitest";
import { canConvertInTab, CODEC_UNSUPPORTED_WARNING, MediaImportService } from "./media-import-service";
import type { MediaBunnyEngine } from "./mediabunny-engine";
import type { FFmpegFallback } from "./ffmpeg-fallback";

vi.mock("./native-media-bridge", () => ({ nativeMediaAvailable: () => false }));
beforeEach(() => { vi.stubGlobal("document", { createElement: () => { const video = { removeAttribute: () => undefined, load: () => undefined, onloadedmetadata: () => undefined, set src(_: string) { queueMicrotask(() => video.onloadedmetadata()); } }; return video; } }); });

/** A phone clip: the browser plays the sound but has no decoder for the picture. */
const setup = (change: Record<string, unknown> = {}) => {
  const phone = { width: 1080, height: 1920, frameRate: 30, duration: 8, hasVideo: true, hasAudio: true, audioTrackCount: 2, canDecode: true, canDecodeVideo: false, ...change };
  const engine = {
    initialize: vi.fn(), isAvailable: () => true, validateFormat: vi.fn().mockResolvedValue({ supported: true }), generateThumbnails: vi.fn().mockResolvedValue([]), generateWaveform: vi.fn().mockResolvedValue(null),
    extractMetadata: vi.fn().mockImplementation(async (file: File) => (file.name.endsWith(".mov") ? phone : { ...phone, canDecodeVideo: true, audioTrackCount: 1 })),
  };
  const fallback = { transcodeToCompatible: vi.fn().mockResolvedValue(new Blob(["h264"])), probeAudioStreams: vi.fn().mockResolvedValue({ audioStreamCount: 2 }) };
  return { fallback, service: new MediaImportService(engine as unknown as MediaBunnyEngine, fallback as unknown as FFmpegFallback) };
};
const file = () => new File(["hevc"], "phone.mov", { type: "video/quicktime" });

describe("a video whose sound plays but whose picture cannot be decoded", () => {
  it("is converted when it is short, and says so", async () => {
    const { service, fallback } = setup();
    const stages: string[] = [];
    const result = await service.importMedia(file(), { onProgress: (stage) => stages.push(stage) });
    expect(fallback.transcodeToCompatible).toHaveBeenCalledOnce();
    // The phone's second sound track is not in the copy, so it must not be promised either.
    expect(result).toMatchObject({ success: true, media: { name: "phone.mov", convertedCopy: true, metadata: { canDecodeVideo: true, audioTrackCount: 1 } } });
    expect(await result.media!.blob.text()).toBe("h264");
    expect(result.warnings?.[0]).toMatch(/^Pro media proxy: this browser cannot play this video's codec/);
    expect(stages.join()).toContain("Converting the video");
  });
  it("comes in as it is, with a warning, when converting it would take too long in a tab", async () => {
    const { service, fallback } = setup({ width: 2160, height: 3840, frameRate: 60, duration: 30 });
    const result = await service.importMedia(file());
    expect(fallback.transcodeToCompatible).not.toHaveBeenCalled();
    expect(result).toMatchObject({ success: true, warnings: [CODEC_UNSUPPORTED_WARNING] });
  });
  it("still warns when the conversion fails", async () => {
    const { service, fallback } = setup();
    fallback.transcodeToCompatible.mockRejectedValue(new Error("no core"));
    expect(await service.importMedia(file())).toMatchObject({ success: true, warnings: [CODEC_UNSUPPORTED_WARNING] });
  });
  it("leaves a video alone that the browser can play", async () => {
    const { service, fallback } = setup({ canDecodeVideo: true });
    const result = await service.importMedia(file());
    expect(result.warnings).toBeUndefined();
    expect(result.media!.convertedCopy).toBeUndefined();
    expect(await result.media!.blob.text()).toBe("hevc");
    expect(fallback.transcodeToCompatible).not.toHaveBeenCalled();
  });
  it("counts pixels, not seconds", () => {
    expect(canConvertInTab({ width: 1280, height: 720, frameRate: 60, duration: 11 })).toBe(true);
    expect(canConvertInTab({ width: 3840, height: 2160, frameRate: 60, duration: 2 })).toBe(false);
  });
});
