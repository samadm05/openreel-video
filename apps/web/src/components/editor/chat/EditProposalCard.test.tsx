import "../../../test/install-local-storage-mock";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@openreel/core";
const frames = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock("../../../services/agent/proposal-preview", () => ({ renderProposalFrames: frames.render }));
import { useProjectStore } from "../../../stores/project-store";
import { useChatStore } from "../../../stores/chat-store";
import { agentApprovalMode, useSettingsStore } from "../../../stores/settings-store";
import { EditProposalCard } from "./EditProposalCard";
import { ApprovalModeMenu } from "./ApprovalModeMenu";

function proposal() {
  useProjectStore.getState().createNewProject("Review");
  const before = structuredClone(useProjectStore.getState().project) as Project;
  const track = before.timeline.tracks.find((t) => t.type === "video") ?? { ...before.timeline.tracks[0], id: "v", type: "video" as const, clips: [] };
  const clip = { id: "c1", mediaId: "m", trackId: track.id, startTime: 0, duration: 4, inPoint: 0, outPoint: 4, effects: [], audioEffects: [], transform: { position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0, anchor: { x: 0.5, y: 0.5 }, opacity: 1 }, volume: 1, keyframes: [] };
  const after = { ...before, settings: { ...before.settings, width: 1080, height: 1920 }, timeline: { ...before.timeline, duration: 4, tracks: [...before.timeline.tracks.filter((t) => t.id !== track.id), { ...track, clips: [clip] }] } } as Project;
  return { label: "AI edit", before, after };
}

beforeEach(() => { useChatStore.getState().reset(); useSettingsStore.getState().setAgentApprovalMode("ask"); frames.render.mockReset().mockResolvedValue("data:image/jpeg;base64,AA=="); });
afterEach(cleanup);

describe("EditProposalCard", () => {
  it("says what changes, shows both sides, and answers the waiting turn", async () => {
    const resolve = vi.fn(), value = proposal();
    useChatStore.setState({ status: "awaiting_confirm", pendingProposal: { proposal: value, resolve } });
    await act(async () => { render(<EditProposalCard proposal={value} />); });
    expect(screen.getAllByRole("listitem").length).toBeGreaterThan(0);
    expect(screen.getByText(/1080×1920/)).toBeInTheDocument();
    expect(screen.getByText(/Length 0\.0 s → 4\.0 s/)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Frames after the edits" })).toBeInTheDocument();
    expect(frames.render).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.click(screen.getByRole("radio", { name: "Before" })); });
    expect(frames.render).toHaveBeenLastCalledWith(value.before);
    fireEvent.click(screen.getByRole("button", { name: "Apply edits" }));
    expect(resolve).toHaveBeenCalledWith(true);
    expect(useChatStore.getState()).toMatchObject({ pendingProposal: null, status: "running" });
  });

  it("can still be answered when frames cannot be rendered", async () => {
    const resolve = vi.fn(), value = proposal();
    frames.render.mockRejectedValue(new Error("no GPU"));
    useChatStore.setState({ status: "awaiting_confirm", pendingProposal: { proposal: value, resolve } });
    await act(async () => { render(<EditProposalCard proposal={value} />); });
    expect(screen.getByText("There is no picture to show here.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(resolve).toHaveBeenCalledWith(false);
  });
});

describe("ApprovalModeMenu", () => {
  it("switches between modes, each setting exactly one policy", () => {
    render(<ApprovalModeMenu disabled={false} />);
    for (const [name, mode, state] of [
      [/Review first/, "review", { agentReviewEdits: true, agentAutoConfirm: false, agentDryRun: false }],
      [/Automatic/, "auto", { agentReviewEdits: false, agentAutoConfirm: true, agentDryRun: false }],
      [/Plan only/, "preview", { agentReviewEdits: false, agentAutoConfirm: false, agentDryRun: true }],
      [/Ask before removing/, "ask", { agentReviewEdits: false, agentAutoConfirm: false, agentDryRun: false }],
    ] as const) {
      fireEvent.keyDown(screen.getByRole("button", { name: /^Edit approval/ }), { key: "Enter" });
      fireEvent.click(screen.getByRole("menuitemradio", { name }));
      expect(useSettingsStore.getState()).toMatchObject(state);
      expect(agentApprovalMode(useSettingsStore.getState())).toBe(mode);
    }
  });
});
