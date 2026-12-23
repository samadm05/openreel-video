import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useAssistantMemoryStore } from "../../../stores/assistant-memory-store";
import { AssistantPreferences } from "./AssistantPreferences";

const items = () => useAssistantMemoryStore.getState().items.map((item) => item.text);

describe("AssistantPreferences", () => {
  beforeEach(() => { useAssistantMemoryStore.getState().clear(); useAssistantMemoryStore.getState().setEnabled(true); });

  it("adds, corrects, deletes and clears what is remembered", () => {
    render(<AssistantPreferences disabled={false} />);
    expect(screen.getByText("Nothing yet.")).toBeInTheDocument();
    const field = screen.getByLabelText("Add a preference");
    for (const text of ["Slow cuts", "No emoji"]) { fireEvent.change(field, { target: { value: text } }); fireEvent.submit(field.closest("form")!); }
    expect(items()).toEqual(["Slow cuts", "No emoji"]);
    expect(field).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Edit “Slow cuts”" }));
    fireEvent.change(screen.getByLabelText("Edit preference"), { target: { value: "Fast cuts" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete “No emoji”" }));
    expect(items()).toEqual(["Fast cuts"]);
    fireEvent.click(screen.getByRole("button", { name: "Delete all preferences" }));
    expect(items()).toEqual(["Fast cuts"]);
    fireEvent.click(screen.getByRole("button", { name: "Delete all" }));
    expect(items()).toEqual([]);
  });
  it("explains why a secret was not saved, and can be switched off without losing the list", () => {
    useAssistantMemoryStore.getState().add({ text: "Slow cuts", projectId: null, origin: "assistant" });
    render(<AssistantPreferences disabled={false} />);
    const field = screen.getByLabelText("Add a preference");
    fireEvent.change(field, { target: { value: "my password is hunter22" } });
    fireEvent.submit(field.closest("form")!);
    expect(screen.getByRole("alert")).toHaveTextContent("it was not saved");
    fireEvent.click(screen.getByRole("switch", { name: "Use saved preferences" }));
    expect(useAssistantMemoryStore.getState().enabled).toBe(false);
    expect(within(screen.getByRole("list", { name: "Saved preferences" })).getByText("Slow cuts")).toBeInTheDocument();
  });
});
