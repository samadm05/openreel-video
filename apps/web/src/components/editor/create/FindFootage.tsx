import { useEffect, useMemo, useState, type JSX } from "react";
import { Button, Input } from "@openreel/ui";
import { useT } from "@openreel/i18n/react";
import { searchFootage, type FootageEntry, type FootageHit } from "@openreel/core/intelligence";
import { useProjectStore } from "../../../stores/project-store";
import { useTimelineStore } from "../../../stores/timeline-store";
import { getMediaIntelligenceStore } from "../../../stores/media-intelligence-store";
import { toast } from "../../../stores/notification-store";
import { insertFromSource, openInSourceMonitor, setSourceMarks } from "../../../services/source-monitor-commands";
import { clock } from "./parts";
import { useKnownFootage } from "./speech";

const kinds: Record<FootageHit["kind"], string> = { speech: "Said", note: "Described", shot: "Picture", name: "File name" };

/** Search the project's own footage by what is said, how it was described, how it looks, or its name. */
export function FindFootage(): JSX.Element {
  const t = useT();
  const items = useProjectStore((s) => s.project.mediaLibrary.items);
  const media = useMemo(() => items.filter((item) => ["video", "audio", "image"].includes(item.type) && !item.isPlaceholder), [items]);
  const [query, setQuery] = useState("");
  const [settled, setSettled] = useState("");
  const { analyses, transcripts } = useKnownFootage(media);
  useEffect(() => { const timer = window.setTimeout(() => setSettled(query.trim()), 200); return () => window.clearTimeout(timer); }, [query]);
  const entries = useMemo<FootageEntry[]>(() => media.map((item) => ({ mediaId: item.id, mediaName: item.name, mediaType: item.type as FootageEntry["mediaType"], duration: item.metadata.duration || 0, analysis: analyses[item.id]?.analysis ?? null, transcript: transcripts[item.id]?.transcript ?? null })), [media, analyses, transcripts]);
  const hits = useMemo(() => (settled ? searchFootage(entries, settled, { limit: 30 }) : []), [entries, settled]);
  const unseen = media.filter((item) => !analyses[item.id]?.analysis && analyses[item.id]?.status !== "offline");
  const working = media.filter((item) => analyses[item.id]?.status === "analyzing");
  const failed = media.filter((item) => analyses[item.id]?.status === "error");
  const unheard = media.filter((item) => item.type !== "image" && transcripts[item.id]?.status !== "ready").length;

  const isPicture = (hit: FootageHit) => media.find((item) => item.id === hit.mediaId)?.type === "image";
  const show = (hit: FootageHit): boolean => {
    const opened = openInSourceMonitor(hit.mediaId, hit.start);
    if (!opened.success) { toast.error(t("Could not open the clip"), opened.message); return false; }
    if (!isPicture(hit)) setSourceMarks(hit.mediaId, { in: hit.start, out: hit.end });
    return true;
  };
  const insert = async (hit: FootageHit) => {
    const result = isPicture(hit)
      ? await useProjectStore.getState().placeMediaClip(hit.mediaId, undefined, useTimelineStore.getState().playheadPosition).then((r) => ({ success: r.success, message: r.error?.message ?? "" }))
      : show(hit) ? await insertFromSource() : null;
    if (result && !result.success) toast.error(t("Could not insert the clip"), result.message);
  };

  if (!media.length) return <p className="p-3 text-center text-[12px] leading-5 text-fg-2">{t("Add media to search it.")}</p>;
  return (
    <div className="space-y-3">
      <Input type="search" aria-label={t("Search your footage")} placeholder={t("Words, a description, dark, still, a file name…")} value={query} onChange={(event) => setQuery(event.target.value)} className="h-[30px] text-[12px] md:text-[12px]" />
      {unseen.length > 0 && (
        <div className="space-y-1.5 rounded-md border border-border bg-bg-2 p-2.5">
          <p className="text-[11px] leading-4 text-fg-2" role="status">{working.length ? t("Looking at {name}…", { name: working[0].name }) : t("{count} files have not been looked at. This runs on this device and is remembered.", { count: unseen.length })}</p>
          <Button type="button" variant="outline" size="sm" className="h-7 text-[11px]" disabled={working.length > 0} onClick={() => { for (const item of unseen) void getMediaIntelligenceStore().getState().analyze(item); }}>{t("Look at all footage")}</Button>
        </div>
      )}
      {failed.map((item) => <p key={item.id} role="alert" className="text-[11px] leading-4 text-status-error">{item.name}: {analyses[item.id]?.error}</p>)}
      {settled && !hits.length && <p className="text-[12px] text-fg-2">{t("Nothing matched. Search looks for words, not meaning.")}</p>}
      <ul className="space-y-1.5" aria-label={t("Moments found")}>
        {hits.map((hit, index) => (
          <li key={`${hit.mediaId}-${hit.start}-${index}`} className="rounded-md border border-border bg-bg-2 p-2">
            <div className="flex items-baseline justify-between gap-2 text-[11px]"><span className="min-w-0 truncate text-fg-2">{hit.mediaName}</span>{!isPicture(hit) && <span className="shrink-0 tabular-nums text-fg-muted">{clock(hit.start)}–{clock(hit.end)}</span>}</div>
            <p className="my-1 line-clamp-3 text-[12px] leading-4 text-fg"><span className="text-fg-muted">{t(kinds[hit.kind])}: </span>{hit.text}</p>
            <div className="flex gap-1">
              <Button type="button" variant="outline" size="sm" className="h-6 px-2 text-[11px]" onClick={() => void insert(hit)}>{t("Insert")}</Button>
              <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-[11px]" onClick={() => show(hit)}>{t("View")}</Button>
            </div>
          </li>
        ))}
      </ul>
      {unheard > 0 && <p className="text-[11px] leading-4 text-fg-muted">{t("{count} files have no transcript, so what is said in them cannot be found yet. Transcribe a clip in the Source monitor, or make a first cut with Listen for speech on.", { count: unheard })}</p>}
    </div>
  );
}
