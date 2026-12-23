import { useEffect, useMemo, useState, type JSX } from "react";
import { Button, ToggleGroup, ToggleGroupItem } from "@openreel/ui";
import { describeProjectChanges } from "@openreel/core/intelligence";
import { useT } from "@openreel/i18n/react";
import { useChatStore } from "../../../stores/chat-store";
import type { EditProposal } from "../../../services/agent/editing-session";
import { renderProposalFrames } from "../../../services/agent/proposal-preview";

type Side = "before" | "after";
const MAX_LINES = 8;

/** The turn's finished edits, shown before anything reaches the project. */
export function EditProposalCard({ proposal }: { proposal: EditProposal }): JSX.Element {
  const t = useT();
  const resolveProposal = useChatStore((s) => s.resolveProposal);
  const diff = useMemo(() => describeProjectChanges(proposal.before, proposal.after), [proposal]);
  const [side, setSide] = useState<Side>("after");
  const [frames, setFrames] = useState<Partial<Record<Side, string | null>>>({});
  const loaded = side in frames;
  useEffect(() => {
    if (loaded) return;
    let live = true;
    renderProposalFrames(proposal[side]).catch(() => null).then((image) => { if (live) setFrames((current) => ({ ...current, [side]: image })); });
    return () => { live = false; };
  }, [proposal, side, loaded]);
  const image = frames[side];
  const { before, after } = diff;
  const size = (value: typeof before) => `${value.width}×${value.height}`;
  return (
    <section aria-label={t("Proposed edits")} data-testid="edit-proposal" className="rounded-lg border border-border bg-bg-2 p-2.5 text-[12px]">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="font-medium text-fg">{t("Review these edits")}</h4>
        <ToggleGroup type="single" size="sm" value={side} onValueChange={(value) => { if (value) setSide(value as Side); }} aria-label={t("Compare")}>
          <ToggleGroupItem value="before" className="h-6 px-2 text-[11px]">{t("Before")}</ToggleGroupItem>
          <ToggleGroupItem value="after" className="h-6 px-2 text-[11px]">{t("After")}</ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className="mb-2 grid min-h-20 place-items-center overflow-hidden rounded bg-bg-0 text-[11px] text-fg-muted">
        {image ? <img src={image} alt={side === "after" ? t("Frames after the edits") : t("Frames before the edits")} className="max-h-72 w-full object-contain" />
          : <span className="p-3">{!loaded ? t("Rendering frames…") : t("There is no picture to show here.")}</span>}
      </div>
      <ul className="mb-2 list-disc space-y-0.5 pl-4 leading-5 text-fg-2">
        {diff.changes.slice(0, MAX_LINES).map((change) => <li key={change.text}>{change.text}</li>)}
        {diff.changes.length > MAX_LINES && <li>{t("{count} more changes", { count: diff.changes.length - MAX_LINES })}</li>}
        {!diff.changes.length && <li>{t("Only details that are not listed here changed.")}</li>}
      </ul>
      <p className="mb-2.5 text-[11px] tabular-nums text-fg-muted">
        {t("Length {before} s → {after} s", { before: before.duration.toFixed(1), after: after.duration.toFixed(1) })}
        {size(before) !== size(after) && ` · ${size(before)} → ${size(after)}`}
      </p>
      <div className="flex items-center gap-1.5">
        <Button type="button" size="sm" onClick={() => resolveProposal(true)} className="h-7 rounded-md bg-accent px-2.5 text-[11px] font-medium text-accent-fg hover:bg-accent/90">{t("Apply edits")}</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => resolveProposal(false)} className="h-7 rounded-md px-2.5 text-[11px] font-medium text-fg-2 hover:bg-hover">{t("Discard")}</Button>
      </div>
    </section>
  );
}
