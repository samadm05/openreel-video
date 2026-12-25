import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Clip, Track } from "@openreel/core";

// The other sections have their own tests; here only what they are pointed at matters.
vi.mock("../", () => {
  const Stub = ({ clipId }: { clipId?: string }) => <i data-testid="other-section" data-clip={clipId} />;
  return { AudioDuckingSection: Stub, AudioEffectsSection: Stub, AudioTextSyncPanel: Stub, AutoCutSilenceSection: Stub, NoiseReductionSection: Stub, RepairSection: ({ clipId }: { clipId: string }) => <i data-testid="repair" data-clip={clipId} /> };
});
vi.mock("../VoiceOverPanel", () => ({ VoiceOverPanel: () => null }));
vi.mock("../EssentialSoundSection", () => ({ EssentialSoundSection: () => null }));
vi.mock("../PrimaryAudioProperties", () => ({ PrimaryAudioProperties: () => null }));
vi.mock("../AudioChannelsSection", () => ({ AudioChannelsSection: () => null }));
vi.mock("../ReduceReverbSection", () => ({ default: ({ clipId }: { clipId: string }) => <i data-testid="reverb" data-clip={clipId} /> }));

import { createEmptyProject } from "../../../../stores/project/project-helpers";
import { useProjectStore } from "../../../../stores/project-store";
import { AudioTab } from "./AudioTab";

const clip = (id: string, trackId: string, volume: number, audioEffects: Clip["audioEffects"] = []): Clip => ({
  id, trackId, mediaId: "media-1", startTime: 0, duration: 4, inPoint: 0, outPoint: 4, effects: [], audioEffects, volume, keyframes: [],
  transform: { position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0, anchor: { x: 0.5, y: 0.5 }, opacity: 1 },
});
const track = (id: string, type: Track["type"], clips: Clip[]): Track => ({ id, type, name: id, clips, transitions: [], locked: false, hidden: false, muted: false, solo: false });

function open(pictureVolume: number, soundEffects: Clip["audioEffects"] = []) {
  useProjectStore.getState().createNewProject();
  const project = useProjectStore.getState().project;
  useProjectStore.setState({ project: { ...project, timeline: { ...project.timeline, duration: 4, tracks: [track("v1", "video", [clip("picture", "v1", pictureVolume)]), track("a1", "audio", [clip("sound", "a1", 1, soundEffects)])] } } });
  render(<AudioTab clipId="picture" clipType="video" showAudioEffects noiseReductionSectionTitle="Noise" selectedNoiseReductionEffect={null} />);
}

describe("the Audio tab of a video whose sound is a clip of its own", () => {
  afterEach(() => { cleanup(); useProjectStore.setState({ project: createEmptyProject("Reset") }); });

  it("shows the enhancement of the sound clip, not an untouched button", async () => {
    open(0, [{ id: "enhance", type: "enhanceSpeech", enabled: true, params: { mix: 65 } }]);
    expect(screen.queryByTestId("enhance-speech-apply")).toBeNull();
    expect(screen.getByText("65%")).toBeTruthy();
    expect(screen.getByTestId("enhance-speech-mix-note").textContent).toContain("Lower Mix");
    fireEvent.click(screen.getByTestId("enhance-speech-remove"));
    await vi.waitFor(() => expect(useProjectStore.getState().getClip("sound")?.audioEffects).toEqual([]));
    expect(await screen.findByTestId("enhance-speech-apply")).toBeTruthy();
  });

  it("points the other sound tools at it too", async () => {
    open(0);
    expect((await screen.findByTestId("reverb")).dataset.clip).toBe("sound");
    expect(screen.getByTestId("repair").dataset.clip).toBe("sound");
  });

  it("stays on the video when its own sound is heard", async () => {
    open(1);
    expect((await screen.findByTestId("reverb")).dataset.clip).toBe("picture");
  });
});
