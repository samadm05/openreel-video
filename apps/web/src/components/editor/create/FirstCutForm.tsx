import { useMemo, type JSX } from "react";
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@openreel/ui";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../../stores/project-store";
import { activeBrand, brandLook, ensureBrandLogo, findBrandLogo, useBrandStore } from "../../../stores/brand-store";
import { useCreateStore } from "../../../stores/create-store";
import { createFirstCuts, footageOf } from "../../../services/first-cut/create-cut";
import { aspectOf, Choice, Field, FootagePicker, JobProgress, NumberField, Option, Shape, SpeechModel } from "./parts";
import { CutResults } from "./CutResults";
import { useKnownFootage } from "./speech";

const NO_MUSIC = "none";

export function FirstCutForm({ onAddMedia }: { onAddMedia: () => void }): JSX.Element {
  const t = useT();
  const project = useProjectStore((s) => s.project);
  const draft = useCreateStore((s) => s.cut), edit = useCreateStore((s) => s.editCut);
  const job = useCreateStore((s) => s.job), start = useCreateStore((s) => s.start), cancel = useCreateStore((s) => s.cancel);
  const brands = useBrandStore(), brand = activeBrand(brands);
  const withBrand = brands.configured && draft.useBrand;
  const logoId = useMemo(() => findBrandLogo(project, brand)?.id, [project, brand]);
  const items = footageOf(project, logoId ? [logoId] : []);
  const chosen = items.filter((item) => !draft.leftOut.includes(item.id));
  const music = project.mediaLibrary.items.filter((item) => item.type === "audio" && !item.isPlaceholder);
  const { untranscribed } = useKnownFootage(chosen);
  const cta = draft.cta ?? (withBrand ? brand.ctaText : "");
  const busy = !!job;

  const make = () => void start("cut", project.id, async (options) => {
    const logoMediaId = withBrand && brand.logo ? await ensureBrandLogo(brand) : null;
    const hooks = draft.hooks.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 6);
    return createFirstCuts({
      name: t("First cut"), goal: draft.goal.trim(), targetDuration: Math.min(3600, Math.max(3, draft.seconds || 30)), pacing: draft.pacing, approach: draft.approach, variants: draft.variants,
      mediaIds: chosen.map((item) => item.id), aspect: aspectOf(draft.shape), followPeople: draft.followPeople,
      captions: draft.captions ? (withBrand && brand.captionStyle ? { animationStyle: brand.captionStyle } : {}) : null,
      ...(hooks.length ? { hookTexts: hooks } : {}), ...(cta.trim() ? { ctaText: cta.trim() } : {}),
      ...(draft.musicMediaId && music.some((m) => m.id === draft.musicMediaId) ? { musicMediaId: draft.musicMediaId } : {}),
      ...(withBrand ? { look: brandLook(brand) } : {}), ...(logoMediaId ? { logoMediaId } : {}),
    }, { ...options, transcribe: draft.transcribe, speechModel: draft.speechModel });
  });

  if (!items.length) return (
    <div className="space-y-2 rounded-md border border-dashed border-border p-4 text-center">
      <p className="text-[12px] leading-5 text-fg-2">{t("Add your clips first. OpenReel looks at them on this device, picks the best moments and puts together a cut you can edit.")}</p>
      <Button type="button" size="sm" className="workspace-ai-primary h-8" onClick={onAddMedia}>{t("Add media")}</Button>
    </div>
  );
  return (
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (!busy && chosen.length) make(); }}>
      <Field label={t("What is this video for?")}>{(id) => (
        <Textarea id={id} rows={3} value={draft.goal} disabled={busy} maxLength={1000} className="resize-none text-[12px]" placeholder={t("e.g. Show how our window cleaning transforms a house, for local homeowners")} onChange={(event) => edit({ goal: event.target.value })} />
      )}</Field>
      <FootagePicker items={items} leftOut={draft.leftOut} disabled={busy} onChange={(leftOut) => edit({ leftOut })} />
      <Shape value={draft.shape} disabled={busy} onChange={(shape, seconds) => edit({ shape, ...(draft.seconds === 30 || draft.seconds === 60 ? { seconds } : {}) })} />
      <div className="grid grid-cols-2 gap-2">
        <NumberField label={t("Length in seconds")} value={draft.seconds} min={3} max={3600} disabled={busy} onChange={(seconds) => edit({ seconds })} />
        <NumberField label={t("Versions")} value={draft.variants} min={1} max={6} disabled={busy} onChange={(variants) => edit({ variants })} />
      </div>
      <Choice label={t("Pace")} value={draft.pacing} disabled={busy} onChange={(pacing) => edit({ pacing })} options={[{ value: "calm", label: t("Calm") }, { value: "balanced", label: t("Balanced") }, { value: "fast", label: t("Fast") }]} />
      <Choice label={t("Built around")} value={draft.approach} disabled={busy} onChange={(approach) => edit({ approach })} options={[
        { value: "auto", label: t("Auto"), title: t("What suits the footage: a voice-over, speech or pictures") },
        { value: "voiceover", label: t("Voice-over"), title: t("Start and end on the speaker, and show the other clips while the voice carries on") }, { value: "talking", label: t("Speech"), title: t("Keep the strongest lines and cover cuts with other shots") }, { value: "montage", label: t("Pictures"), title: t("Cut between the best shots") },
      ]} />
      <Field label={draft.variants > 1 ? t("Opening titles, one per version") : t("Opening title")}>{(id) => (
        <Textarea id={id} rows={draft.variants > 1 ? 3 : 1} value={draft.hooks} disabled={busy} maxLength={700} className="min-h-[30px] resize-none text-[12px]" placeholder={t("Optional")} onChange={(event) => edit({ hooks: event.target.value })} />
      )}</Field>
      <Field label={t("Call to action at the end")}>{(id) => (
        <Input id={id} value={cta} disabled={busy} maxLength={120} className="h-[30px] text-[12px] md:text-[12px]" placeholder={t("Optional")} onChange={(event) => edit({ cta: event.target.value })} />
      )}</Field>
      {music.length > 0 && <Field label={t("Music")} hint={t("Only use music you have the rights to.")}>{(id) => (
        <Select value={music.some((m) => m.id === draft.musicMediaId) ? draft.musicMediaId! : NO_MUSIC} disabled={busy} onValueChange={(value) => edit({ musicMediaId: value === NO_MUSIC ? null : value })}>
          <SelectTrigger id={id} className="h-[30px] text-[12px] md:text-[12px]"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value={NO_MUSIC}>{t("No music")}</SelectItem>{music.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}</SelectContent>
        </Select>
      )}</Field>}
      <Option label={t("Captions")} hint={t("From what is said.")} checked={draft.captions} disabled={busy} onChange={(captions) => edit({ captions })} />
      {untranscribed.length > 0 && <Option label={t("Listen for speech")} checked={draft.transcribe} disabled={busy} onChange={(transcribe) => edit({ transcribe })}
        hint={t("Needed for captions and for cutting to what is said. Runs on this device.")} />}
      {untranscribed.length > 0 && draft.transcribe && <SpeechModel value={draft.speechModel} disabled={busy} onChange={(speechModel) => edit({ speechModel })} />}
      <Option label={t("Keep people in frame")} hint={t("When the shape crops the picture. Runs on this device. The first time it downloads a person detector.")} checked={draft.followPeople} disabled={busy} onChange={(followPeople) => edit({ followPeople })} />
      {brands.configured && <Option label={brand.name ? t("Use the {name} brand", { name: brand.name }) : t("Use your brand")} hint={t("Colors, font, caption style and logo.")} checked={draft.useBrand} disabled={busy} onChange={(useBrand) => edit({ useBrand })} />}
      {job?.kind === "cut" ? <JobProgress job={job} onCancel={cancel} /> : (
        <Button type="submit" disabled={busy || !chosen.length} className="workspace-ai-primary w-full">{draft.variants > 1 ? t("Make {count} versions", { count: draft.variants }) : t("Make first cut")}</Button>
      )}
      <CutResults kind="cut" />
    </form>
  );
}
