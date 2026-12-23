import type { Project } from "@openreel/core";
import { projectContentDuration } from "@openreel/core/intelligence";

/** A contact sheet of a project state, rendered by the preview engine. Null when there is nothing to show. */
export async function renderProposalFrames(project: Project, count = 4): Promise<string | null> {
  const duration = projectContentDuration(project);
  if (!(duration > 0)) return null;
  const { inspectFrames } = await import("./frame-inspection");
  const { calculateProjectDuration } = await import("@openreel/core/timeline/project-duration");
  const end = Math.min(duration, calculateProjectDuration(project));
  if (!(end > 0)) return null;
  const times = Array.from({ length: count }, (_, index) => Math.max(0, Math.min(end - 0.05, (end * (index + 0.35)) / count)));
  const result = await inspectFrames(project, { times, maxSize: 320 });
  return result.image?.dataUrl ?? null;
}
