import { describe, expect, it } from "vitest";
import type { Project } from "@openreel/core";
import { explainIds } from "./id-hints";

const project = {
  mediaLibrary: { items: [{ id: "m1", name: "interview.mp4" }] },
  timeline: { tracks: [{ id: "t1", name: "Main", type: "video", clips: [{ id: "c1", mediaId: "m1", startTime: 0, duration: 6 }] }, { id: "t2", name: "B-roll", type: "video", clips: [] }] },
  textClips: [{ id: "x1", text: "Hello", startTime: 1, duration: 2.5 }],
} as unknown as Project;

describe("explaining a wrong ID", () => {
  it("says what the ID belongs to and which would fit", () => {
    expect(explainIds("trim_clip", { clipId: "t2", inPoint: 2 }, project)).toBe("clipId t2 is a track (B-roll, video), not a clip. Use one of these: c1 (interview.mp4, 0-6 s on Main).");
    expect(explainIds("add_clip", { trackId: "t1", mediaId: "nope" }, project)).toBe("mediaId nope is not the ID of any media item. Use one of these: m1 (interview.mp4).");
  });

  it("knows that text tools want a text overlay", () => {
    expect(explainIds("update_text_clip", { clipId: "c1" }, project)).toContain('Use one of these: x1 ("Hello", 1-3.5 s)');
    expect(explainIds("update_text_clip", { clipId: "x1" }, project)).toBe("");
  });

  it("stays quiet when the IDs are right, and short when there are many", () => {
    expect(explainIds("add_transition", { clipAId: "c1", duration: 1, clipBId: "c1" }, project)).toBe("");
    const many = { ...project, timeline: { tracks: [{ id: "t", name: "V", type: "video", clips: Array.from({ length: 40 }, (_, i) => ({ id: `k${i}`, mediaId: "m1", startTime: i, duration: 1 })) }] } } as unknown as Project;
    expect(explainIds("get_clip", { clipId: "?" }, many)).toMatch(/k9 .*; and 30 more\.$/);
    expect(explainIds("get_clip", { clipId: "?" }, { ...project, timeline: { tracks: [] } } as unknown as Project)).toContain("There is no clip yet.");
  });
});
