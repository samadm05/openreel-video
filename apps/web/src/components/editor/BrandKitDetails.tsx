import { useId, useRef, useState, type JSX } from "react";
import { Button, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@openreel/ui";
import type { CaptionAnimationStyle } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { activeBrand, ensureBrandLogo, findBrandLogo, MAX_BRAND_KITS, readLogo, useBrandStore } from "../../stores/brand-store";
import { useProjectStore } from "../../stores/project-store";
import { toast } from "../../stores/notification-store";

/** Switch between brands, add one, or delete the open one. Hidden until there is a brand. */
export function BrandKitPicker(): JSX.Element | null {
  const t = useT();
  const { kits, activeId, configured, select, add, remove } = useBrandStore();
  const [confirming, setConfirming] = useState(false);
  if (!configured) return null;
  return (
    <div className="mb-2 space-y-1.5">
      <div className="flex gap-1.5">
        <Select value={activeId} onValueChange={(id) => { setConfirming(false); select(id); }}>
          <SelectTrigger aria-label={t("Brand kit")} className="h-[30px] min-w-0 flex-1 text-[12px]"><SelectValue /></SelectTrigger>
          <SelectContent>{kits.map((kit) => <SelectItem key={kit.id} value={kit.id}>{kit.name || t("Unnamed brand")}</SelectItem>)}</SelectContent>
        </Select>
        <Button type="button" variant="outline" size="sm" className="h-[30px] text-[11px]" disabled={kits.length >= MAX_BRAND_KITS} onClick={() => { setConfirming(false); add(""); }}>{t("New")}</Button>
        <Button type="button" variant="ghost" size="sm" className="h-[30px] text-[11px]" onClick={() => setConfirming(true)}>{t("Delete")}</Button>
      </div>
      {confirming && (
        <div role="alertdialog" aria-label={t("Delete this brand kit?")} className="flex items-center justify-between gap-2 rounded-md border border-border bg-bg-2 p-2 text-[11px]">
          <span>{t("Delete this brand kit?")}</span>
          <span className="flex gap-1">
            <Button type="button" variant="destructive" size="sm" className="h-6 px-2 text-[11px]" onClick={() => { setConfirming(false); remove(activeId); }}>{t("Delete")}</Button>
            <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-[11px]" onClick={() => setConfirming(false)}>{t("Cancel")}</Button>
          </span>
        </div>
      )}
    </div>
  );
}

const AUTO = "auto";

/** The parts of a brand that cuts made from footage, and the assistant, use. */
export function BrandDetails(): JSX.Element {
  const t = useT();
  const id = useId();
  const kit = useBrandStore(activeBrand), update = useBrandStore((s) => s.update), saved = useBrandStore((s) => s.saved);
  const project = useProjectStore((s) => s.project);
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const inProject = kit.logo ? !!findBrandLogo(project, kit) : false;
  const captions: readonly [string, string][] = [
    [AUTO, t("Standard")], ["word-highlight", t("Highlight each word")], ["word-by-word", t("Word by word")], ["karaoke", t("Karaoke")], ["bounce", t("Bounce")], ["typewriter", t("Typewriter")], ["none", t("Still")],
  ];
  return (
    <div className="mt-3 space-y-3">
      <div className="space-y-1.5">
        <p className="text-[11px] text-fg-muted">{t("Logo")}</p>
        <div className="flex items-center gap-2">
          {kit.logo && <img src={kit.logo.dataUrl} alt={t("Brand logo")} className="h-9 w-14 rounded border border-border bg-bg-0 object-contain p-1" />}
          <Button type="button" variant="outline" size="sm" className="h-7 text-[11px]" onClick={() => input.current?.click()}>{kit.logo ? t("Replace") : t("Choose logo")}</Button>
          {kit.logo && <Button type="button" variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => update({ logo: null })}>{t("Remove")}</Button>}
          {kit.logo && !inProject && <Button type="button" variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => void ensureBrandLogo(kit).catch((e: Error) => toast.error(t("Could not add the logo"), e.message))}>{t("Add to project")}</Button>}
        </div>
        <Input ref={input} type="file" accept="image/*" className="hidden" aria-label={t("Brand logo file")} onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setError(null);
          void readLogo(file).then((logo) => update({ logo })).catch((e: Error) => setError(e.message));
        }} />
        {error && <p role="alert" className="text-[11px] text-status-error">{error}</p>}
      </div>
      <div className="space-y-1.5"><Label htmlFor={`${id}-cta`} className="text-[11px] text-fg-muted">{t("Call to action")}</Label>
        <Input id={`${id}-cta`} value={kit.ctaText} maxLength={120} placeholder={t("e.g. Get a free quote")} className="h-[30px] text-[12px] md:text-[12px]" onChange={(event) => update({ ctaText: event.target.value })} /></div>
      <div className="space-y-1.5"><Label htmlFor={`${id}-site`} className="text-[11px] text-fg-muted">{t("Website")}</Label>
        <Input id={`${id}-site`} value={kit.website} maxLength={200} inputMode="url" className="h-[30px] text-[12px] md:text-[12px]" onChange={(event) => update({ website: event.target.value })} /></div>
      <div className="space-y-1.5"><Label htmlFor={`${id}-captions`} className="text-[11px] text-fg-muted">{t("Caption style")}</Label>
        <Select value={kit.captionStyle ?? AUTO} onValueChange={(value) => update({ captionStyle: value === AUTO ? null : value as CaptionAnimationStyle })}>
          <SelectTrigger id={`${id}-captions`} className="h-[30px] text-[12px]"><SelectValue /></SelectTrigger>
          <SelectContent>{captions.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
        </Select></div>
      <div className="space-y-1.5"><Label htmlFor={`${id}-rules`} className="text-[11px] text-fg-muted">{t("Editing guidelines")}</Label>
        <Textarea id={`${id}-rules`} rows={3} value={kit.guidelines} maxLength={1000} placeholder={t("e.g. Calm pace, no slang, always end on the finished result")} className="resize-none text-[12px]" onChange={(event) => update({ guidelines: event.target.value })} />
        <p className="text-[11px] leading-4 text-fg-muted">{t("New cuts use the logo, colors, font, call to action and caption style. The assistant follows all of it.")}</p></div>
      {!saved && <p role="alert" className="text-[11px] text-status-error">{t("This browser did not save the last change. Free some site storage, or use a smaller logo.")}</p>}
    </div>
  );
}
