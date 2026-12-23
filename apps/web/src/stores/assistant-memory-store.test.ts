import { beforeEach, describe, expect, it } from "vitest";
import { MAX_PREFERENCE_LENGTH, MAX_PREFERENCES, preferencesFor, useAssistantMemoryStore } from "./assistant-memory-store";
import { useBrandStore } from "./brand-store";
import { assistantContext } from "../services/agent/assistant-context";

const store = () => useAssistantMemoryStore.getState();
const project = { id: "p1", mediaLibrary: { items: [] } } as never;

describe("what the assistant remembers", () => {
  beforeEach(() => { localStorage.clear(); store().clear(); store().setEnabled(true); useBrandStore.getState().load(); });

  it("saves, edits and deletes preferences, and keeps project ones to their project", () => {
    const everywhere = store().add({ text: "  Never use\n emoji ", projectId: null, origin: "user" });
    store().add({ text: "Slow cuts", projectId: "p2", origin: "assistant" });
    expect(everywhere.text).toBe("Never use emoji");
    expect(store().add({ text: "never use EMOJI", projectId: null, origin: "user" }).id).toBe(everywhere.id);
    expect(preferencesFor("p1").map((p) => p.text)).toEqual(["Never use emoji"]);
    expect(preferencesFor("p2")).toHaveLength(2);
    store().edit(everywhere.id, "Emoji are fine");
    expect(JSON.parse(localStorage.getItem("openreel-assistant-preferences")!).state.items[0].text).toBe("Emoji are fine");
    expect(store().remove(everywhere.id)).toBe(true);
    expect(store().remove(everywhere.id)).toBe(false);
    expect(store().items).toHaveLength(1);
  });
  it("refuses anything that looks like a secret, is empty, too long, or one too many", () => {
    const add = (text: string) => () => store().add({ text, projectId: null, origin: "assistant" });
    for (const text of ["My password is hunter22", "use sk-ant-REDACTED", "API key: abc123"]) expect(add(text)).toThrow(/password or key/);
    expect(add("Keep the tone secretive and use token gestures")).not.toThrow();
    expect(add("  ")).toThrow("Write the preference");
    expect(add("x".repeat(MAX_PREFERENCE_LENGTH + 1))).toThrow("under 300");
    for (let n = store().items.length; n < MAX_PREFERENCES; n++) add(`Preference ${n}`)();
    expect(add("One more")).toThrow("full");
  });
  it("tells the model only what applies, and nothing when switched off or empty", () => {
    expect(assistantContext(project)).toBe("");
    const kept = store().add({ text: "Two-word captions", projectId: "p1", origin: "user" });
    store().add({ text: "Other project only", projectId: "p2", origin: "user" });
    expect(assistantContext(project)).toContain(`[${kept.id}] Two-word captions`);
    expect(assistantContext(project)).not.toContain("Other project only");
    store().setEnabled(false);
    expect(assistantContext(project)).toBe("");
    useBrandStore.getState().update({ name: "Clearview", ctaText: "Get a free quote" });
    expect(assistantContext(project)).toMatch(/"name":"Clearview".*"ctaText":"Get a free quote"/);
  });
});
