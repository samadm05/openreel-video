import { useEffect, useRef, type JSX } from "react";
import { Button } from "@openreel/ui";
import { useT } from "@openreel/i18n/react";
import { listSequences } from "@openreel/core/timeline/sequences";
import { openSequence } from "../../../services/sequence-commands";
import { useProjectStore } from "../../../stores/project-store";
import { useCreateStore, type CreateKind, type CreateOutcome } from "../../../stores/create-store";
import { clock } from "./parts";

const roles: Record<string, string> = { hook: "Opening", body: "Middle", closer: "Ending", broll: "Cutaway" };

/** What was made and why. Every item is an ordinary sequence that can be opened and edited. */
export function CutResults({ kind }: { kind: CreateKind }): JSX.Element | null {
  const t = useT();
  const project = useProjectStore((s) => s.project);
  const outcome = useCreateStore((s) => s.outcome);
  const error = useCreateStore((s) => s.error);
  const section = useRef<HTMLElement>(null);
  const shown = useRef(outcome);
  // The form is taller than the panel: bring a new result into view, but not one that was already there.
  useEffect(() => { if (outcome && outcome !== shown.current) section.current?.scrollIntoView?.({ block: "start" }); shown.current = outcome; }, [outcome]);
  if (error && error.kind === kind && error.projectId === project.id) return <p role="alert" className="rounded-md border border-status-error/40 bg-status-error/10 p-2.5 text-[12px] leading-5 text-fg">{error.message}</p>;
  if (!outcome || outcome.kind !== kind || outcome.projectId !== project.id) return null;
  const sequences = listSequences(project);
  // Undo leaves the sequence that was filled in place, so ask for its clips, not only for its name.
  const present = (cut: CreateOutcome["cuts"][number]) => !!sequences.find((s) => s.id === cut.sequenceId)?.timeline.tracks.some((track) => track.clips.length > 0);
  const notices = [...new Set([...outcome.problems, ...outcome.cuts.flatMap((cut) => cut.notices)])];
  return (
    <section ref={section} aria-label={t("Result")} className="space-y-2" data-testid="create-result">
      {outcome.cuts.map((cut) => {
        const here = present(cut), open = here && cut.sequenceId === project.activeSequenceId;
        return (
          <article key={cut.sequenceId} className="rounded-md border border-border bg-bg-2 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="min-w-0 truncate text-[12px] font-medium text-fg">{cut.sequenceName}</h4>
              {!here ? <span className="text-[11px] text-fg-muted">{t("Undone")}</span> : open ? <span className="text-[11px] text-fg-muted">{t("On the timeline")}</span>
                : <Button type="button" variant="outline" size="sm" className="h-6 px-2 text-[11px]" onClick={() => void openSequence(cut.sequenceId)}>{t("Open")}</Button>}
            </div>
            <p className="mt-0.5 text-[11px] tabular-nums text-fg-muted">
              {[clock(cut.duration), t("{count} shots", { count: cut.segments.length }), ...(cut.captionCount ? [t("{count} captions", { count: cut.captionCount })] : [])].join(" · ")}
            </p>
            {cut.reasons?.length ? <p className="mt-1 text-[11px] leading-4 text-fg-2">{cut.reasons.join(" ")}</p> : null}
            <details className="mt-1.5">
              <summary className="cursor-pointer text-[11px] text-fg-2">{t("Why these shots")}</summary>
              <ol className="mt-1 max-h-48 space-y-1 overflow-auto">
                {cut.segments.map((segment, i) => (
                  <li key={i} className="text-[11px] leading-4 text-fg-muted">
                    <span className="tabular-nums text-fg-2">{clock(segment.start)}</span>{" "}<span className="text-fg-2">{t(roles[segment.role] ?? segment.role)}</span>{" "}
                    {project.mediaLibrary.items.find((m) => m.id === segment.mediaId)?.name} {clock(segment.sourceStart)}–{clock(segment.sourceEnd)}. {segment.reason}
                  </li>
                ))}
              </ol>
            </details>
          </article>
        );
      })}
      {outcome.framedShots > 0 && <p className="text-[11px] leading-4 text-fg-2">{t("Framed around people in {count} shots.", { count: outcome.framedShots })}</p>}
      {notices.length > 0 && <ul role="status" className="list-disc space-y-1 pl-4 text-[11px] leading-4 text-fg-2">{notices.map((notice) => <li key={notice}>{notice}</li>)}</ul>}
      <p className="text-[11px] leading-4 text-fg-muted">{t("Everything here is ordinary clips, text and captions. Change anything by hand, or undo to remove it.")}</p>
    </section>
  );
}
