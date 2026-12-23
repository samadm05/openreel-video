import type { JSX } from "react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@openreel/ui";
import { useT } from "@openreel/i18n/react";
import { agentApprovalMode, useSettingsStore, type AgentApprovalMode } from "../../../stores/settings-store";

/** Choose how the assistant's edits reach the project. */
export function ApprovalModeMenu({ disabled }: { disabled: boolean }): JSX.Element {
  const t = useT();
  const mode = useSettingsStore(agentApprovalMode);
  const setMode = useSettingsStore((s) => s.setAgentApprovalMode);
  const options: Record<AgentApprovalMode, { label: string; hint: string }> = {
    ask: { label: t("Ask before removing"), hint: t("Edits apply as one undo step. Deleting is confirmed first.") },
    review: { label: t("Review first"), hint: t("See every edit together, then apply or discard.") },
    auto: { label: t("Automatic"), hint: t("Edits apply without questions. You can still undo.") },
    preview: { label: t("Plan only"), hint: t("Nothing is applied to the timeline.") },
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" disabled={disabled} aria-label={t("Edit approval: {mode}", { mode: options[mode].label })} title={options[mode].hint}
          className="h-6 rounded-md px-1.5 text-[11px] font-normal text-fg-2 hover:bg-hover hover:text-fg">
          {options[mode].label}<span aria-hidden="true" className="ml-1">▾</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuRadioGroup value={mode} onValueChange={(value) => setMode(value as AgentApprovalMode)}>
          {(Object.keys(options) as AgentApprovalMode[]).map((key) => (
            <DropdownMenuRadioItem key={key} value={key} className="items-start">
              <span className="grid gap-0.5"><span>{options[key].label}</span><span className="text-[11px] leading-4 text-fg-muted">{options[key].hint}</span></span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
