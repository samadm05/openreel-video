import { useId, useState, type JSX } from "react";
import { Button, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@openreel/ui";
import { useT } from "@openreel/i18n/react";
import { MAX_PREFERENCE_LENGTH, useAssistantMemoryStore, type AssistantPreference } from "../../../stores/assistant-memory-store";
import { useProjectStore } from "../../../stores/project-store";

type Scope = "everywhere" | "project";

/** Everything the assistant remembers between chats, open to reading, editing and deleting. */
export function AssistantPreferences({ disabled }: { disabled: boolean }): JSX.Element {
  const t = useT();
  const id = useId();
  const { items, enabled, setEnabled, add, edit, remove, clear } = useAssistantMemoryStore();
  const project = useProjectStore((s) => (s.hasOpenProject ? s.project : null));
  const [text, setText] = useState("");
  const [scope, setScope] = useState<Scope>("everywhere");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = (work: () => void) => { try { work(); setError(null); return true; } catch (e) { setError((e as Error).message); return false; } };
  const where = (item: AssistantPreference) => (item.projectId === null ? t("All projects") : item.projectId === project?.id ? t("This project") : t("Another project"));
  return (
    <section aria-labelledby={`${id}-title`} className="space-y-3 border-t border-border pt-4">
      <div className="flex items-start justify-between gap-3">
        <div><h3 id={`${id}-title`} className="text-sm font-medium text-fg">{t("What the assistant remembers")}</h3>
          <p id={`${id}-hint`} className="mt-1 text-[11px] leading-4 text-fg-2">{t("Preferences you wrote or agreed to. They stay on this device and are sent to your model with each request.")}</p></div>
        <Switch aria-label={t("Use saved preferences")} aria-describedby={`${id}-hint`} checked={enabled} disabled={disabled} onCheckedChange={setEnabled} />
      </div>
      {items.length > 0 ? (
        <ul className="max-h-48 space-y-1 overflow-auto" aria-label={t("Saved preferences")}>
          {items.map((item) => (
            <li key={item.id} className="rounded-md border border-border bg-bg-2 px-2.5 py-1.5">
              {editing?.id === item.id ? (
                <form className="flex gap-1.5" onSubmit={(event) => { event.preventDefault(); if (attempt(() => edit(item.id, editing.text))) setEditing(null); }}>
                  <Input autoFocus aria-label={t("Edit preference")} value={editing.text} maxLength={MAX_PREFERENCE_LENGTH} className="h-7 text-[12px] md:text-[12px]" onChange={(event) => setEditing({ id: item.id, text: event.target.value })} />
                  <Button type="submit" size="sm" className="h-7 text-[11px]">{t("Save")}</Button>
                </form>
              ) : (
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 text-[12px] leading-5 text-fg">{item.text}<span className="ml-1.5 text-[11px] text-fg-muted">{where(item)}</span></p>
                  <span className="flex shrink-0 gap-1">
                    <Button type="button" variant="ghost" size="sm" disabled={disabled} className="h-6 px-1.5 text-[11px]" aria-label={t("Edit “{text}”", { text: item.text })} onClick={() => setEditing({ id: item.id, text: item.text })}>{t("Edit")}</Button>
                    <Button type="button" variant="ghost" size="sm" disabled={disabled} className="h-6 px-1.5 text-[11px]" aria-label={t("Delete “{text}”", { text: item.text })} onClick={() => remove(item.id)}>{t("Delete")}</Button>
                  </span>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="text-[12px] text-fg-muted">{t("Nothing yet.")}</p>}
      <form className="space-y-1.5" onSubmit={(event) => { event.preventDefault(); if (attempt(() => add({ text, projectId: scope === "project" && project ? project.id : null, origin: "user" }))) setText(""); }}>
        <Label htmlFor={`${id}-new`} className="text-xs">{t("Add a preference")}</Label>
        <div className="flex gap-1.5">
          <Input id={`${id}-new`} value={text} disabled={disabled} maxLength={MAX_PREFERENCE_LENGTH} placeholder={t("e.g. Keep captions to two words, never use emoji")} className="h-7 min-w-0 flex-1 text-[12px] md:text-[12px]" onChange={(event) => setText(event.target.value)} />
          {project && <Select value={scope} disabled={disabled} onValueChange={(value) => setScope(value as Scope)}>
            <SelectTrigger aria-label={t("Where it applies")} className="h-7 w-32 text-[12px]"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="everywhere">{t("All projects")}</SelectItem><SelectItem value="project">{t("This project")}</SelectItem></SelectContent>
          </Select>}
          <Button type="submit" size="sm" variant="outline" disabled={disabled || !text.trim()} className="h-7 text-[11px]">{t("Add")}</Button>
        </div>
        {error && <p role="alert" className="text-[11px] text-status-error">{error}</p>}
      </form>
      {items.length > 0 && (confirming
        ? <p className="flex items-center gap-2 text-[11px] text-fg-2">{t("Delete every preference?")}<Button type="button" variant="destructive" size="sm" className="h-6 px-2 text-[11px]" onClick={() => { clear(); setConfirming(false); }}>{t("Delete all")}</Button><Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-[11px]" onClick={() => setConfirming(false)}>{t("Cancel")}</Button></p>
        : <Button type="button" variant="ghost" size="sm" disabled={disabled} className="h-6 px-1.5 text-[11px] text-fg-2" onClick={() => setConfirming(true)}>{t("Delete all preferences")}</Button>)}
    </section>
  );
}
