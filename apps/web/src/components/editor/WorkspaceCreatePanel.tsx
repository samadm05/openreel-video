import { useEffect, useState, type JSX } from "react";
import { ScrollArea } from "@openreel/ui";
import { useProjectStore } from "../../stores/project-store";
import { useBrandStore } from "../../stores/brand-store";
import { useCreateStore } from "../../stores/create-store";
import { WorkspaceTabs, workspaceTabPanel } from "./WorkspacePrimitives";
import { FirstCutForm } from "./create/FirstCutForm";
import { ShortsForm } from "./create/ShortsForm";
import { FindFootage } from "./create/FindFootage";

type Tab = "cut" | "shorts" | "find";

/** From raw footage to an editable cut. Works on this device, with or without a connected model. */
export function WorkspaceCreatePanel({ onAddMedia }: { onAddMedia: () => void }): JSX.Element {
  const projectId = useProjectStore((s) => s.project.id);
  const [tab, setTab] = useState<Tab>(() => useCreateStore.getState().job?.kind ?? useCreateStore.getState().outcome?.kind ?? "cut");
  useEffect(() => { useCreateStore.getState().openProject(projectId); }, [projectId]);
  useEffect(() => { useBrandStore.getState().load(); }, []);
  return (
    <div className="workspace-generate workspace-create flex h-full min-h-0 flex-col">
      <WorkspaceTabs label="Create from footage" value={tab} onChange={setTab} options={[{ value: "cut", label: "First cut" }, { value: "shorts", label: "Shorts" }, { value: "find", label: "Find footage" }]} />
      <ScrollArea {...workspaceTabPanel("Create from footage", tab)} className="min-h-0 flex-1">
        <div className="p-2.5">{tab === "cut" ? <FirstCutForm onAddMedia={onAddMedia} /> : tab === "shorts" ? <ShortsForm onAddMedia={onAddMedia} /> : <FindFootage />}</div>
      </ScrollArea>
    </div>
  );
}
