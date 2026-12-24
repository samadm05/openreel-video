import { useId, type JSX, type ReactNode } from "react";
import { Button, Checkbox, Input, Label, Progress, Switch, ToggleGroup, ToggleGroupItem } from "@openreel/ui";
import type { MediaItem } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import type { CutAspect } from "../../../services/first-cut/first-cut-service";
import type { CreateJob } from "../../../stores/create-store";
import type { WhisperModelKey } from "../../../workers/whisper-models";

/** Where a cut will be watched. Sets the frame, and suggests a length. */
export const SHAPES: readonly { value: string; label: string; hint: string; aspect: CutAspect; seconds: number }[] = [
  { value: "vertical", label: "9:16", hint: "Reels, TikTok, Shorts", aspect: "9:16", seconds: 30 },
  { value: "portrait", label: "4:5", hint: "Feed post", aspect: "4:5", seconds: 30 },
  { value: "square", label: "1:1", hint: "Square post", aspect: "1:1", seconds: 30 },
  { value: "wide", label: "16:9", hint: "YouTube", aspect: "16:9", seconds: 60 },
  { value: "project", label: "Same", hint: "Same as this project", aspect: "project", seconds: 60 },
];
export const aspectOf = (shape: string): CutAspect => SHAPES.find((s) => s.value === shape)?.aspect ?? "9:16";
export const clock = (seconds: number): string => { const s = Math.max(0, seconds); return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`; };

export function Field({ label, children, hint }: { label: string; children: (id: string) => ReactNode; hint?: ReactNode }): JSX.Element {
  const id = useId();
  return <div className="space-y-1.5"><Label htmlFor={id} className="text-[11px] text-fg-3">{label}</Label>{children(id)}{hint && <p className="text-[11px] leading-4 text-fg-muted">{hint}</p>}</div>;
}

export function Choice<T extends string>({ label, value, onChange, options, disabled }: { label: string; value: T; onChange: (value: T) => void; options: readonly { value: T; label: string; title?: string }[]; disabled?: boolean }): JSX.Element {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <p id={id} className="text-[11px] text-fg-3">{label}</p>
      <ToggleGroup type="single" size="sm" value={value} disabled={disabled} aria-labelledby={id} onValueChange={(next) => { if (next) onChange(next as T); }} className="grid auto-cols-fr grid-flow-col gap-1">
        {options.map((option) => <ToggleGroupItem key={option.value} value={option.value} title={option.title} className="h-7 min-w-0 px-1 text-[11px]">{option.label}</ToggleGroupItem>)}
      </ToggleGroup>
    </div>
  );
}

export function Shape({ value, onChange, disabled }: { value: string; onChange: (value: string, seconds: number) => void; disabled?: boolean }): JSX.Element {
  const t = useT();
  const shape = SHAPES.find((s) => s.value === value) ?? SHAPES[0];
  return (
    <div>
      <Choice label={t("Shape")} value={shape.value} disabled={disabled} onChange={(next) => onChange(next, SHAPES.find((s) => s.value === next)!.seconds)} options={SHAPES.map((s) => ({ value: s.value, label: t(s.label), title: t(s.hint) }))} />
      <p className="mt-1 text-[11px] text-fg-muted">{t(shape.hint)}</p>
    </div>
  );
}

/** A number box that tolerates half-typed values and settles inside its limits when left. */
export function NumberField({ label, value, min, max, onChange, disabled }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void; disabled?: boolean }): JSX.Element {
  return <Field label={label}>{(id) => (
    <Input id={id} type="number" inputMode="numeric" min={min} max={max} disabled={disabled} value={Number.isFinite(value) ? value : ""} className="h-[30px] text-[12px] md:text-[12px]"
      onChange={(event) => onChange(event.target.value === "" ? NaN : Number(event.target.value))}
      onBlur={() => onChange(Math.min(max, Math.max(min, Math.round(Number.isFinite(value) ? value : min))))} />
  )}</Field>;
}

export function Option({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }): JSX.Element {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0"><Label htmlFor={id} className="text-[12px]">{label}</Label>{hint && <p id={`${id}-hint`} className="mt-0.5 text-[11px] leading-4 text-fg-muted">{hint}</p>}</div>
      <Switch id={id} aria-describedby={hint ? `${id}-hint` : undefined} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

/** Which on-device model listens, with what it costs to use. */
export function SpeechModel({ value, onChange, disabled }: { value: WhisperModelKey; onChange: (value: WhisperModelKey) => void; disabled?: boolean }): JSX.Element {
  const t = useT();
  return (
    <div>
      <Choice label={t("Speech model")} value={value} disabled={disabled} onChange={onChange} options={[{ value: "accurate", label: t("Accurate") }, { value: "fast", label: t("Fast") }]} />
      <p className="mt-1 text-[11px] leading-4 text-fg-muted">{value === "accurate"
        ? t("Downloads about 760 MB the first time. Without a graphics card it needs several minutes for each minute of speech.")
        : t("Downloads about 100 MB the first time. Mishears more words.")}</p>
    </div>
  );
}

/** Which clips may be used. Everything is in by default; unticking leaves a clip out. */
export function FootagePicker({ items, leftOut, onChange, disabled }: { items: readonly MediaItem[]; leftOut: readonly string[]; onChange: (leftOut: string[]) => void; disabled?: boolean }): JSX.Element {
  const t = useT();
  const used = items.filter((item) => !leftOut.includes(item.id)).length;
  return (
    <details className="rounded-md border border-border bg-bg-2 px-2.5 py-1.5">
      <summary className="cursor-pointer text-[12px] text-fg-2">{t("Using {used} of {total} clips", { used, total: items.length })}</summary>
      <ul className="mt-1.5 max-h-40 space-y-1 overflow-auto">
        {items.map((item) => (
          <li key={item.id}>
            <Label className="flex items-center gap-2 py-0.5 text-[11px] font-normal text-fg-2">
              <Checkbox disabled={disabled} checked={!leftOut.includes(item.id)} onCheckedChange={(checked) => onChange(checked === true ? leftOut.filter((id) => id !== item.id) : [...leftOut, item.id])} />
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              {item.type === "video" && <span className="tabular-nums text-fg-muted">{clock(item.metadata.duration)}</span>}
            </Label>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function JobProgress({ job, onCancel }: { job: CreateJob; onCancel: () => void }): JSX.Element {
  const t = useT();
  return (
    <div className="space-y-1.5" role="status">
      <div className="flex items-center justify-between gap-2 text-[11px] text-fg-2"><span className="min-w-0 truncate">{job.message}</span><span className="tabular-nums">{Math.round(job.progress * 100)}%</span></div>
      <Progress value={job.progress * 100} aria-label={t("Progress")} className="h-1.5" />
      <Button type="button" variant="outline" size="sm" className="h-7 w-full text-[12px]" onClick={onCancel}>{t("Cancel")}</Button>
    </div>
  );
}
