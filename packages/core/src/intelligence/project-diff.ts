import type { Project } from "../types/project";
import type { Clip, Subtitle } from "../types/timeline";
import type { TextClip } from "../text/types";
import { sequenceContentDuration, syncActiveSequence } from "../timeline/sequences";

export type ProjectChangeKind = "added" | "removed" | "changed";

export interface ProjectChange {
  readonly kind: ProjectChangeKind;
  /** What was touched, e.g. "clip", "title", "caption". */
  readonly subject: "clip" | "title" | "caption" | "track" | "transition" | "marker" | "graphic" | "sequence" | "media" | "settings";
  readonly text: string;
  readonly count: number;
}

export interface ProjectDiff {
  readonly changes: readonly ProjectChange[];
  readonly before: { readonly duration: number; readonly clips: number; readonly width: number; readonly height: number };
  readonly after: { readonly duration: number; readonly clips: number; readonly width: number; readonly height: number };
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const near = (a = 0, b = 0) => Math.abs(a - b) < 1e-4;
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const seconds = (value: number) => `${(Math.round(value * 10) / 10).toFixed(1)} s`;

/** Sequence length including titles, which do not live in track.clips. */
export function projectContentDuration(project: Project): number {
  const tracks = new Set(project.timeline.tracks.map((t) => t.id));
  return Math.max(sequenceContentDuration(project.timeline), 0, ...(project.textClips ?? []).filter((c) => tracks.has(c.trackId)).map((c) => c.startTime + c.duration));
}

interface Entry<T> { item: T; trackId: string }
const clipsOf = (project: Project) => new Map(project.timeline.tracks.flatMap((track) => track.clips.map((clip): [string, Entry<Clip>] => [clip.id, { item: clip, trackId: track.id }])));

/** Ways one clip can differ, each reported in plain words. */
const CLIP_CHECKS: readonly [string, (a: Entry<Clip>, b: Entry<Clip>) => boolean][] = [
  ["trimmed", (a, b) => !near(a.item.inPoint, b.item.inPoint) || !near(a.item.outPoint, b.item.outPoint)],
  ["moved", (a, b) => a.trackId !== b.trackId || !near(a.item.startTime, b.item.startTime)],
  ["changed speed", (a, b) => !near(a.item.speed ?? 1, b.item.speed ?? 1) || !same(a.item.reversed ?? false, b.item.reversed ?? false) || !same(a.item.speedKeyframes, b.item.speedKeyframes)],
  ["re-framed", (a, b) => !same(a.item.transform, b.item.transform)],
  ["re-leveled", (a, b) => !near(a.item.volume, b.item.volume) || !same(a.item.fade, b.item.fade) || !same(a.item.automation, b.item.automation)],
  ["with new effects", (a, b) => !same(a.item.effects, b.item.effects) || !same(a.item.audioEffects, b.item.audioEffects) || !same(a.item.colorGrading, b.item.colorGrading)],
  ["with new keyframes", (a, b) => !same(a.item.keyframes, b.item.keyframes)],
];

function listChanges<T extends { id: string }>(before: readonly T[], after: readonly T[], subject: ProjectChange["subject"], noun: string, many?: string): ProjectChange[] {
  const old = new Map(before.map((item) => [item.id, item]));
  const now = new Map(after.map((item) => [item.id, item]));
  const added = after.filter((item) => !old.has(item.id)).length;
  const removed = before.filter((item) => !now.has(item.id)).length;
  const changed = after.filter((item) => old.has(item.id) && !same(old.get(item.id), item)).length;
  return [
    ...(added ? [{ kind: "added" as const, subject, count: added, text: `${plural(added, noun, many)} added` }] : []),
    ...(removed ? [{ kind: "removed" as const, subject, count: removed, text: `${plural(removed, noun, many)} removed` }] : []),
    ...(changed ? [{ kind: "changed" as const, subject, count: changed, text: `${plural(changed, noun, many)} changed` }] : []),
  ];
}

/** Compare two states of a project and say, in plain words, what an edit did to it. Reads the open sequence in detail. */
export function describeProjectChanges(beforeInput: Project, afterInput: Project): ProjectDiff {
  const before = syncActiveSequence(beforeInput), after = syncActiveSequence(afterInput);
  const changes: ProjectChange[] = [];
  const add = (kind: ProjectChangeKind, subject: ProjectChange["subject"], count: number, text: string) => { if (count) changes.push({ kind, subject, count, text }); };

  const switched = before.activeSequenceId !== after.activeSequenceId && !!after.activeSequenceId;
  const oldSequences = new Set((before.sequences ?? []).map((s) => s.id));
  const fresh = (after.sequences ?? []).filter((s) => !oldSequences.has(s.id));
  // The first sequence entry only records the timeline that was already open.
  const newSequences = before.sequences ? fresh : fresh.filter((s) => s.id !== after.sequences?.[0]?.id);
  add("added", "sequence", newSequences.length, `${plural(newSequences.length, "new sequence")}: ${newSequences.slice(0, 3).map((s) => s.name).join(", ")}${newSequences.length > 3 ? "…" : ""}`);
  add("removed", "sequence", (before.sequences ?? []).filter((s) => !(after.sequences ?? []).some((n) => n.id === s.id)).length, "A sequence was removed");

  if (!same({ w: before.settings.width, h: before.settings.height }, { w: after.settings.width, h: after.settings.height }))
    add("changed", "settings", 1, `Frame size ${before.settings.width}×${before.settings.height} → ${after.settings.width}×${after.settings.height}`);
  if (before.settings.frameRate !== after.settings.frameRate) add("changed", "settings", 1, `Frame rate ${before.settings.frameRate} → ${after.settings.frameRate}`);

  const oldClips = switched ? new Map<string, Entry<Clip>>() : clipsOf(before), nextClips = clipsOf(after);
  add("added", "clip", [...nextClips.keys()].filter((key) => !oldClips.has(key)).length, `${plural([...nextClips.keys()].filter((key) => !oldClips.has(key)).length, "clip")} added`);
  add("removed", "clip", [...oldClips.keys()].filter((key) => !nextClips.has(key)).length, `${plural([...oldClips.keys()].filter((key) => !nextClips.has(key)).length, "clip")} removed`);
  for (const [label, differs] of CLIP_CHECKS) {
    const count = [...oldClips].filter(([key, entry]) => nextClips.has(key) && differs(entry, nextClips.get(key)!)).length;
    add("changed", "clip", count, `${plural(count, "clip")} ${label}`);
  }

  const onTracks = (project: Project): TextClip[] => { const ids = new Set(project.timeline.tracks.map((t) => t.id)); return (project.textClips ?? []).filter((c) => ids.has(c.trackId)); };
  changes.push(...listChanges(switched ? [] : onTracks(before), onTracks(after), "title", "title"));
  changes.push(...listChanges<Subtitle>(switched ? [] : before.timeline.subtitles, after.timeline.subtitles, "caption", "caption"));
  const transitions = (project: Project) => project.timeline.tracks.flatMap((t) => t.transitions);
  changes.push(...listChanges(switched ? [] : transitions(before), transitions(after), "transition", "transition"));
  changes.push(...listChanges(switched ? [] : before.timeline.markers, after.timeline.markers, "marker", "marker"));
  const graphics = (project: Project) => [...(project.shapeClips ?? []), ...(project.svgClips ?? []), ...(project.stickerClips ?? [])] as { id: string }[];
  changes.push(...listChanges(graphics(before), graphics(after), "graphic", "graphic"));
  if (!switched) {
    const bare = (project: Project) => project.timeline.tracks.map(({ clips: _c, transitions: _t, ...rest }) => rest);
    changes.push(...listChanges(bare(before), bare(after), "track", "track"));
  }
  changes.push(...listChanges(before.mediaLibrary.items.map(({ id, name }) => ({ id, name })), after.mediaLibrary.items.map(({ id, name }) => ({ id, name })), "media", "media file"));

  const state = (project: Project) => ({ duration: projectContentDuration(project), clips: project.timeline.tracks.reduce((n, t) => n + t.clips.length, 0), width: project.settings.width, height: project.settings.height });
  return { changes, before: state(before), after: state(after) };
}

/** One line for a card or a log: "3 clips trimmed, 12 captions added. 42.0 s → 30.0 s". */
export function summarizeProjectDiff(diff: ProjectDiff, limit = 4): string {
  if (!diff.changes.length) return "No changes";
  const parts = diff.changes.slice(0, limit).map((change) => change.text);
  if (diff.changes.length > limit) parts.push(`${diff.changes.length - limit} more`);
  const length = near(diff.before.duration, diff.after.duration) ? "" : `. ${seconds(diff.before.duration)} → ${seconds(diff.after.duration)}`;
  return parts.join(", ") + length;
}
