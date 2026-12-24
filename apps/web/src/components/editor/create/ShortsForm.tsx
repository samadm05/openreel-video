import type { JSX } from "react";
import { Button, Input } from "@openreel/ui";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../../stores/project-store";
import { activeBrand, brandLook, ensureBrandLogo, useBrandStore } from "../../../stores/brand-store";
import { useCreateStore } from "../../../stores/create-store";
import { createShorts } from "../../../services/first-cut/create-cut";
import { DEFAULT_CUT_CAPTIONS } from "../../../services/first-cut/first-cut-service";
import { aspectOf, Field, FootagePicker, JobProgress, NumberField, Option, Shape, SpeechModel } from "./parts";
import { CutResults } from "./CutResults";
import { useKnownFootage } from "./speech";

export function ShortsForm({ onAddMedia }: { onAddMedia: () => void }): JSX.Element {
  const t = useT();
  const project = useProjectStore((s) => s.project);
  const draft = useCreateStore((s) => s.shorts), edit = useCreateStore((s) => s.editShorts);
  const job = useCreateStore((s) => s.job), start = useCreateStore((s) => s.start), cancel = useCreateStore((s) => s.cancel);
  const brands = useBrandStore(), brand = activeBrand(brands), withBrand = brands.configured && draft.useBrand;
  const items = project.mediaLibrary.items.filter((item) => item.type === "video" && !item.isPlaceholder);
  const chosen = items.filter((item) => !draft.leftOut.includes(item.id));
  const { untranscribed } = useKnownFootage(chosen);
  const busy = !!job;
  const min = Math.min(draft.min || 20, draft.max || 60), max = Math.max(draft.min || 20, draft.max || 60);

  const make = () => void start("shorts", project.id, async (options) => {
    const logoMediaId = withBrand && brand.logo ? await ensureBrandLogo(brand) : null;
    return createShorts({
      count: draft.count, minDuration: min, maxDuration: max, mediaIds: chosen.map((item) => item.id), aspect: aspectOf(draft.shape), followPeople: draft.followPeople, ...(draft.goal.trim() ? { goal: draft.goal.trim() } : {}),
      captions: draft.captions ? { ...DEFAULT_CUT_CAPTIONS, ...(withBrand && brand.captionStyle ? { animationStyle: brand.captionStyle } : {}) } : null,
      ...(withBrand ? { look: brandLook(brand) } : {}), ...(logoMediaId ? { logoMediaId } : {}),
    }, { ...options, transcribe: true, speechModel: draft.speechModel });
  });

  if (!items.length) return (
    <div className="space-y-2 rounded-md border border-dashed border-border p-4 text-center">
      <p className="text-[12px] leading-5 text-fg-2">{t("Add a long recording, such as a podcast or an interview, to turn its strongest passages into short clips.")}</p>
      <Button type="button" size="sm" className="workspace-ai-primary h-8" onClick={onAddMedia}>{t("Add media")}</Button>
    </div>
  );
  return (
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (!busy && chosen.length) make(); }}>
      <p className="text-[12px] leading-5 text-fg-2">{t("Finds passages that make sense on their own, trims pauses, and gives each one its own sequence. The original stays as it is.")}</p>
      <FootagePicker items={items} leftOut={draft.leftOut} disabled={busy} onChange={(leftOut) => edit({ leftOut })} />
      <Field label={t("Topics to favor")}>{(id) => <Input id={id} value={draft.goal} disabled={busy} maxLength={300} className="h-[30px] text-[12px] md:text-[12px]" placeholder={t("Optional")} onChange={(event) => edit({ goal: event.target.value })} />}</Field>
      <div className="grid grid-cols-3 gap-2">
        <NumberField label={t("Clips")} value={draft.count} min={1} max={12} disabled={busy} onChange={(count) => edit({ count })} />
        <NumberField label={t("Shortest, s")} value={draft.min} min={3} max={600} disabled={busy} onChange={(value) => edit({ min: value })} />
        <NumberField label={t("Longest, s")} value={draft.max} min={5} max={900} disabled={busy} onChange={(value) => edit({ max: value })} />
      </div>
      <Shape value={draft.shape} disabled={busy} onChange={(shape) => edit({ shape })} />
      <Option label={t("Captions")} hint={t("Word by word, from what is said.")} checked={draft.captions} disabled={busy} onChange={(captions) => edit({ captions })} />
      <Option label={t("Keep people in frame")} hint={t("When the shape crops the picture. Runs on this device. The first time it downloads a person detector.")} checked={draft.followPeople} disabled={busy} onChange={(followPeople) => edit({ followPeople })} />
      {brands.configured && <Option label={brand.name ? t("Use the {name} brand", { name: brand.name }) : t("Use your brand")} hint={t("Colors, font, caption style and logo.")} checked={draft.useBrand} disabled={busy} onChange={(useBrand) => edit({ useBrand })} />}
      {untranscribed.length > 0 && <p className="text-[11px] leading-4 text-fg-muted">{t("Passages are picked from what is said, so the recording is transcribed on this device first.")}</p>}
      {untranscribed.length > 0 && <SpeechModel value={draft.speechModel} disabled={busy} onChange={(speechModel) => edit({ speechModel })} />}
      {job?.kind === "shorts" ? <JobProgress job={job} onCancel={cancel} /> : <Button type="submit" disabled={busy || !chosen.length} className="workspace-ai-primary w-full">{t("Find and make shorts")}</Button>}
      <CutResults kind="shorts" />
    </form>
  );
}
