import "fake-indexeddb/auto";
import { transcribeMediaTracked } from "../../services/source-transcripts/transcribe";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MEDIA_ANALYSIS_VERSION, type MediaAnalysis } from "@openreel/core/intelligence";
import type { MediaItem } from "@openreel/core";

const fake = vi.hoisted(() => ({ hold: null as Promise<void> | null, run: 0, broken: new Set<string>() }));
// Decoding needs a browser. The stores, planner, engine and undo are the real code.
vi.mock("../../services/media-intelligence/analyze", () => ({
  analyzeMediaItem: vi.fn(async (media: MediaItem, mediaHash: string): Promise<MediaAnalysis> => {
    await fake.hold;
    if (fake.broken.has(media.id)) throw new Error("This video cannot be decoded for analysis.");
    const shot = { start: 0, end: 12, keyTime: 6, luma: 0.5, saturation: 0.3, sharpness: 0.5, motion: 0.1, motionLevel: "gentle" as const, quality: 0.8, issues: [] };
    return { version: MEDIA_ANALYSIS_VERSION, mediaHash, mediaType: "video", duration: 12, createdAt: 1, shots: [shot], notes: [],
      audio: media.id === "b" ? null : { peakDb: -6, typicalDb: -20, noiseFloorDb: -60, thresholdDb: -40, activity: [{ start: 1, end: 9 }], silences: [], steady: false } };
  }),
}));
vi.mock("../../services/source-transcripts/transcribe", () => ({ mediaBlobOf: async (media: MediaItem) => media.blob, transcribeMediaTracked: vi.fn(async () => { throw new Error("The speech model could not be downloaded."); }) }));
vi.mock("../../services/source-transcripts/media-hash", () => ({ hashMediaBlob: async (blob: Blob) => `hash-${(blob as Blob & { fixture: string }).fixture}` }));

import { useProjectStore } from "../../stores/project-store";
import { getMediaIntelligenceStore } from "../../stores/media-intelligence-store";
import { getSourceTranscriptStore } from "../../stores/source-transcript-store";
import { useCreateStore } from "../../stores/create-store";
import { useBrandStore } from "../../stores/brand-store";
import { WorkspaceCreatePanel } from "./WorkspaceCreatePanel";

const media = (id: string): MediaItem => ({
  id, name: `${id}.mp4`, type: "video", blob: Object.assign(new Blob([id]), { fixture: `${id}-${fake.run}` }), fileHandle: null, thumbnailUrl: null, waveformData: null,
  metadata: { duration: 12, width: 1920, height: 1080, frameRate: 30, codec: "avc", sampleRate: 48000, channels: 2, fileSize: 7 },
});
const project = () => useProjectStore.getState().getFullProject();
const clips = () => project().timeline.tracks.flatMap((track) => track.clips);
const openTab = (name: string) => { const tab = screen.getByRole("tab", { name }); fireEvent.mouseDown(tab); fireEvent.click(tab); };

describe("Create from footage", () => {
  beforeEach(() => {
    localStorage.clear();
    fake.run++; fake.hold = null; fake.broken.clear();
    useBrandStore.getState().load();
    getMediaIntelligenceStore().setState({ entries: {} });
    getSourceTranscriptStore().setState({ entries: {}, seenHash: {} });
    useCreateStore.setState({ job: null, outcome: null, error: null, draftProjectId: null });
    useProjectStore.getState().createNewProject("Create", { width: 1920, height: 1080, frameRate: 30 });
    const { project } = useProjectStore.getState();
    useProjectStore.setState({ hasOpenProject: true, project: { ...project, mediaLibrary: { ...project.mediaLibrary, items: [media("a"), media("b")] } } });
  });

  it("asks for clips when there are none", () => {
    const { project } = useProjectStore.getState();
    useProjectStore.setState({ project: { ...project, mediaLibrary: { ...project.mediaLibrary, items: [] } } });
    const add = vi.fn();
    render(<WorkspaceCreatePanel onAddMedia={add} />);
    fireEvent.click(screen.getByRole("button", { name: "Add media" }));
    expect(add).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Make first cut" })).toBeNull();
  });

  it("makes a cut from the chosen settings as one undo step", async () => {
    render(<WorkspaceCreatePanel onAddMedia={vi.fn()} />);
    fireEvent.click(screen.getByRole("switch", { name: "Listen for speech" }));
    fireEvent.click(screen.getByRole("radio", { name: "1:1" }));
    fireEvent.change(screen.getByLabelText("Length in seconds"), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText("Call to action at the end"), { target: { value: "Book now" } });
    fireEvent.click(screen.getByRole("button", { name: "Make first cut" }));
    const result = await screen.findByTestId("create-result");
    expect(within(result).getByText("On the timeline")).toBeInTheDocument();
    expect(project().settings).toMatchObject({ width: 1080, height: 1080 });
    expect(Math.abs(project().timeline.duration - 8)).toBeLessThan(0.3);
    expect(project().textClips?.map((c) => c.text)).toEqual(["Book now"]);
    await act(async () => { await useProjectStore.getState().undo(); });
    expect(clips()).toEqual([]);
    expect(within(result).getByText("Undone")).toBeInTheDocument();
  });

  it("changes nothing when cancelled while looking at footage", async () => {
    let release = () => {};
    fake.hold = new Promise((resolve) => { release = resolve; });
    render(<WorkspaceCreatePanel onAddMedia={vi.fn()} />);
    fireEvent.click(screen.getByRole("switch", { name: "Listen for speech" }));
    fireEvent.click(screen.getByRole("button", { name: "Make first cut" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    release();
    await waitFor(() => expect(useCreateStore.getState().job).toBeNull());
    expect(clips()).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Make first cut" })).toBeEnabled();
  });

  it("says why shorts could not be made when nothing can be transcribed, and leaves the project alone", async () => {
    render(<WorkspaceCreatePanel onAddMedia={vi.fn()} />);
    openTab("Shorts");
    expect(await screen.findByText(/about 760 MB/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Fast" }));
    expect(screen.getByText(/about 100 MB/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Find and make shorts" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/needs a transcript first\..*a\.mp4: .*speech model could not be downloaded\..*No sound to transcribe in b\.mp4/);
    expect(transcribeMediaTracked).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a" }), expect.objectContaining({ model: "fast" }));
    expect(clips()).toEqual([]);
  });

  it("does not carry one project's form into another", () => {
    const view = render(<WorkspaceCreatePanel onAddMedia={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("What is this video for?"), { target: { value: "Clearview ad" } });
    view.unmount();
    const again = render(<WorkspaceCreatePanel onAddMedia={vi.fn()} />);
    expect(screen.getByLabelText("What is this video for?")).toHaveValue("Clearview ad");
    again.unmount();
    const { project } = useProjectStore.getState();
    useProjectStore.setState({ project: { ...project, id: "another" } });
    render(<WorkspaceCreatePanel onAddMedia={vi.fn()} />);
    expect(screen.getByLabelText("What is this video for?")).toHaveValue("");
  });

  it("looks at footage on request, finds moments, and reports files it cannot read", async () => {
    fake.broken.add("a");
    render(<WorkspaceCreatePanel onAddMedia={vi.fn()} />);
    openTab("Find footage");
    fireEvent.click(await screen.findByRole("button", { name: "Look at all footage" }));
    expect(await screen.findByText(/a\.mp4: This video cannot be decoded/)).toBeInTheDocument();
    await act(async () => { await getMediaIntelligenceStore().getState().addNotes(useProjectStore.getState().project.mediaLibrary.items[1], [{ start: 2, end: 5, text: "Sparkling kitchen window", origin: "user" }]); });
    fireEvent.change(screen.getByLabelText("Search your footage"), { target: { value: "kitchen window" } });
    const found = await screen.findByText("Sparkling kitchen window");
    expect(found.closest("li")).toHaveTextContent("b.mp4");
    fireEvent.change(screen.getByLabelText("Search your footage"), { target: { value: "giraffe" } });
    expect(await screen.findByText(/^Nothing matched/)).toBeInTheDocument();
  });
});
