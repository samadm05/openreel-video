import { describe, expect, it } from "vitest";
import { visibleSourceRect, type SubjectSample } from "../ai/subject-reframe";
import type { FirstCutPlan, FirstCutSegment } from "./first-cut";
import { buildFirstCut } from "./first-cut-build";
import { cropMatters, framingKey, planFraming, type SubjectTrack } from "./framing";
import { media, project } from "./test-fixtures";

const VERTICAL = { width: 1080, height: 1920 };
const WIDE = { width: 1920, height: 1080 };
const person = (time: number, cx: number | null): SubjectSample => ({ time, subject: cx === null ? null : { cx, cy: 0.6, width: 0.2, height: 0.8, area: 0.12 }, source: cx === null ? "none" : "person" });
const track = (mediaId: string, positions: readonly (number | null)[]): SubjectTrack => ({ mediaId, sourceWidth: 1920, sourceHeight: 1080, samples: positions.map((x, i) => person(i * 0.5, x)) });
const segment = (mediaId: string, sourceStart: number, start: number, duration = 2): FirstCutSegment =>
  ({ mediaId, mediaType: "video", sourceStart, sourceEnd: sourceStart + duration, start, duration, role: "body", layer: "main", keepAudio: true, reason: "test" });

describe("framing around people", () => {
  it("matters only when filling the frame cuts something away", () => {
    expect(cropMatters(WIDE, VERTICAL)).toBe(true);
    expect(cropMatters(VERTICAL, WIDE)).toBe(true);
    expect(cropMatters(WIDE, { width: 1280, height: 720 })).toBe(false);
    expect(cropMatters({ width: 0, height: 0 }, VERTICAL)).toBe(false);
  });

  it("holds one steady crop across every cut of a recording where the speaker stays put", () => {
    const plan = planFraming(new Map([["a", track("talk", [0.7, 0.71, 0.7, 0.69])], ["b", track("talk", [0.72, 0.71, 0.7])]]), VERTICAL);
    expect(plan.get("a")!.path).toHaveLength(1);
    expect(plan.get("a")!.path[0].x).toBeCloseTo(0.7, 2);
    expect(plan.get("b")!.path).toEqual(plan.get("a")!.path);
  });

  it("uses a steady crop per shot when each shot is still but they differ", () => {
    const plan = planFraming(new Map([["a", track("two", [0.25, 0.25, 0.26])], ["b", track("two", [0.8, 0.8, 0.79])]]), VERTICAL);
    expect([...plan.values()].map((f) => [f.path.length, Number(f.path[0].x.toFixed(2))])).toEqual([[1, 0.25], [1, 0.8]]);
  });

  it("follows someone who walks through the shot", () => {
    const { path } = planFraming(new Map([["a", track("walk", [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8])]]), VERTICAL).get("a")!;
    expect(path).toHaveLength(7);
    path.forEach((p, i) => expect(Math.abs(p.x - (0.2 + i * 0.1)), `at ${p.time} s`).toBeLessThan(0.05));
  });

  it("ignores one stray detection and holds the last place while the person is hidden", () => {
    const { path } = planFraming(new Map([["a", track("walk", [0.2, 0.3, 0.95, 0.5, 0.6, null, null, null, null])]]), VERTICAL).get("a")!;
    expect(Math.max(...path.map((p) => p.x))).toBeLessThan(0.65);
    expect(path[8].x).toBeCloseTo(0.6, 1);
  });

  it("leaves shots centred without a person, or with one that only flickers up", () => {
    const plan = planFraming(new Map([["none", track("x", [null, null, null])], ["flicker", track("y", [null, 0.9, null, null, null])]]), VERTICAL);
    expect(plan.size).toBe(0);
  });

  it("puts the person inside the vertical picture as an editable position, and a walk as position keyframes", () => {
    const source = project([media("talk", 20), media("walk", 20), media("empty", 20)]);
    const segments = [segment("talk", 1, 0), segment("walk", 3, 2), segment("empty", 0, 4)];
    const plan: FirstCutPlan = { approach: "montage", duration: 6, segments, titles: [], notices: [] };
    const framing = planFraming(new Map([
      [framingKey(segments[0]), track("talk", [0.8, 0.8, 0.8, 0.8])],
      [framingKey(segments[1]), track("walk", [0.2, 0.4, 0.6, 0.8, 0.85])],
    ]), VERTICAL);
    const [talk, walk, empty] = buildFirstCut(source, plan, { name: "Cut", settings: VERTICAL, framing }).project.timeline.tracks.find((t) => t.name === "Main")!.clips;
    const geometry = { sourceWidth: 1920, sourceHeight: 1080, projectWidth: 1080, projectHeight: 1920, fitMode: "cover" as const };
    const seen = visibleSourceRect(talk.transform.position, 1, geometry);
    expect(seen.left).toBeLessThan(0.7);
    expect(seen.right).toBeGreaterThan(0.9);
    expect(seen.right).toBeLessThanOrEqual(1.0001);
    expect(talk.keyframes).toEqual([]);
    expect(new Set(walk.keyframes.map((k) => k.property))).toEqual(new Set(["position.x", "position.y"]));
    expect(Math.max(...walk.keyframes.map((k) => k.time))).toBeLessThanOrEqual(walk.duration + 0.01);
    expect(empty.transform.position).toEqual({ x: 0, y: 0 });
    expect([talk, walk, empty].map((c) => [c.transform.fitMode, c.transform.scale.x])).toEqual([["cover", 1], ["cover", 1], ["cover", 1]]);
  });

  it("does not move a picture that is shown whole", () => {
    const source = project([media("talk", 20)]);
    const segments = [segment("talk", 1, 0)];
    const framing = new Map([[framingKey(segments[0]), { sourceWidth: 1920, sourceHeight: 1080, path: [{ time: 0, x: 0.9, y: 0.5 }] }]]);
    const [clip] = buildFirstCut(source, { approach: "montage", duration: 2, segments, titles: [], notices: [] }, { name: "Cut", settings: VERTICAL, framing, fitMode: "contain" }).project.timeline.tracks.find((t) => t.name === "Main")!.clips;
    expect(clip.transform.position).toEqual({ x: 0, y: 0 });
  });
});
