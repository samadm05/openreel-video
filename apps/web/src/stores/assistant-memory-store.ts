import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * What the assistant keeps in mind between chats: short preferences the user wrote, or agreed to when the assistant
 * asked. They live on this device, are all listed in Settings, and can be edited or deleted there.
 */
export interface AssistantPreference {
  readonly id: string;
  readonly text: string;
  /** Applies to one project, or everywhere when null. */
  readonly projectId: string | null;
  readonly origin: "user" | "assistant";
  readonly createdAt: number;
}
export const MAX_PREFERENCES = 60;
export const MAX_PREFERENCE_LENGTH = 300;

interface AssistantMemoryState {
  items: readonly AssistantPreference[];
  /** Off keeps the list but stops sending it to the model. */
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  add: (input: { text: string; projectId: string | null; origin: "user" | "assistant" }) => AssistantPreference;
  edit: (id: string, text: string) => void;
  remove: (id: string) => boolean;
  clear: () => void;
}

/** Keys, tokens and passwords have no place in a list that is sent to a model. */
export const looksSecret = (text: string): boolean =>
  /\b(?:sk|pk|rk|ghp|gho|xox[abps]|AKIA|AIza)[-_A-Za-z0-9]{12,}|-----BEGIN|\b(?:password|passcode|api[ _-]?key|secret|token)\s*(?:is|=|:)\s*\S+/i.test(text);

export function cleanPreference(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) throw new Error("Write the preference first.");
  if (clean.length > MAX_PREFERENCE_LENGTH) throw new Error(`Keep a preference under ${MAX_PREFERENCE_LENGTH} characters.`);
  if (looksSecret(clean)) throw new Error("This looks like a password or key. Preferences are sent to the model, so it was not saved.");
  return clean;
}

export const useAssistantMemoryStore = create<AssistantMemoryState>()(persist((set, get) => ({
  items: [],
  enabled: true,
  setEnabled: (enabled) => set({ enabled }),
  add: ({ text, projectId, origin }) => {
    const clean = cleanPreference(text);
    const same = get().items.find((item) => item.projectId === projectId && item.text.toLowerCase() === clean.toLowerCase());
    if (same) return same;
    if (get().items.length >= MAX_PREFERENCES) throw new Error("The list of preferences is full. Delete some in Settings first.");
    const item: AssistantPreference = { id: `pref-${crypto.randomUUID()}`, text: clean, projectId, origin, createdAt: Date.now() };
    set({ items: [...get().items, item] });
    return item;
  },
  edit: (id, text) => { const clean = cleanPreference(text); set({ items: get().items.map((item) => (item.id === id ? { ...item, text: clean, origin: "user" } : item)) }); },
  remove: (id) => { const left = get().items.filter((item) => item.id !== id); const found = left.length < get().items.length; if (found) set({ items: left }); return found; },
  clear: () => set({ items: [] }),
}), {
  name: "openreel-assistant-preferences", version: 1, partialize: ({ items, enabled }) => ({ items, enabled }),
  merge: (saved, current) => {
    const value = saved as Partial<AssistantMemoryState> | undefined;
    const items = (Array.isArray(value?.items) ? value.items : []).filter((i) => i && typeof i.id === "string" && typeof i.text === "string" && i.text.length <= MAX_PREFERENCE_LENGTH).slice(0, MAX_PREFERENCES);
    return { ...current, items, enabled: value?.enabled !== false };
  },
}));

export const preferencesFor = (projectId: string | null, state: Pick<AssistantMemoryState, "items" | "enabled"> = useAssistantMemoryStore.getState()): readonly AssistantPreference[] =>
  state.enabled ? state.items.filter((item) => item.projectId === null || item.projectId === projectId) : [];
