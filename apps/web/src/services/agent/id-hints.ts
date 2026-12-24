import type { Project } from "@openreel/core";
import { editId, type EditSchema } from "@openreel/core/editing/safe-json";

type Kind = "clip" | "text overlay" | "track" | "media item";
interface Known { kind: Kind; id: string; label: string }

const KIND_OF: Record<string, Kind> = { clipId: "clip", clipAId: "clip", clipBId: "clip", nextClipId: "clip", trackId: "track", mediaId: "media item", musicMediaId: "media item", logoMediaId: "media item" };
const LISTED = 10;
const seconds = (value: number) => String(Math.round(value * 1000) / 1000);

function knownIds(project: Project): Known[] {
  const { tracks } = project.timeline, media = project.mediaLibrary.items;
  const span = (item: { startTime: number; duration: number }) => `${seconds(item.startTime)}-${seconds(item.startTime + item.duration)} s`;
  return [
    ...tracks.flatMap((track) => track.clips.map((clip): Known => ({ kind: "clip", id: clip.id, label: `${media.find((item) => item.id === clip.mediaId)?.name.slice(0, 60) ?? "clip"}, ${span(clip)} on ${track.name}` }))),
    ...(project.textClips ?? []).map((text): Known => ({ kind: "text overlay", id: text.id, label: `"${text.text.slice(0, 40)}", ${span(text)}` })),
    ...tracks.map((track): Known => ({ kind: "track", id: track.id, label: `${track.name.slice(0, 60)}, ${track.type}` })),
    ...media.map((item): Known => ({ kind: "media item", id: item.id, label: item.name.slice(0, 60) })),
  ];
}

/** Small models put quotes or spaces inside an ID. No ID has any, so the meaning is clear. Everything else stays as it was written. */
export function cleanIds<T>(value: T, schema: EditSchema | undefined): T {
  if (typeof value === "string") return (schema?.pattern === editId.pattern ? value.replace(/^[\s"'`]+|[\s"'`]+$/g, "") : value) as T;
  if (Array.isArray(value)) return value.map((item) => cleanIds(item, schema?.items)) as T;
  if (!value || typeof value !== "object" || !schema?.properties) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, Object.hasOwn(schema.properties!, key) ? cleanIds(item, schema.properties![key]) : item])) as T;
}

/**
 * After a failed call: what a wrong ID really belongs to, and which IDs would have fitted. Models mix up clips,
 * tracks and media, and "not found" alone leaves them guessing. Empty when every ID is of the right kind.
 */
export function explainIds(tool: string, args: Record<string, unknown>, project: Project): string {
  const known = knownIds(project);
  return Object.entries(args).flatMap(([key, id]) => {
    const wanted = key === "clipId" && tool.includes("text") ? "text overlay" : KIND_OF[key];
    if (!wanted || typeof id !== "string" || known.some((item) => item.kind === wanted && item.id === id)) return [];
    const other = known.find((item) => item.id === id);
    const fitting = known.filter((item) => item.kind === wanted);
    return [
      `${key} ${id.slice(0, 80)} is ${other ? `a ${other.kind} (${other.label}), not a ${wanted}` : `not the ID of any ${wanted}`}.`,
      fitting.length
        ? `Use one of these: ${fitting.slice(0, LISTED).map((item) => `${item.id} (${item.label})`).join("; ")}${fitting.length > LISTED ? `; and ${fitting.length - LISTED} more` : ""}.`
        : `There is no ${wanted} yet.`,
    ];
  }).join(" ");
}
