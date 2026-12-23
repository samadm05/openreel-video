import { create } from "zustand";
import type { CaptionAnimationStyle, MediaItem, Project } from "@openreel/core";
import type { FirstCutLook } from "@openreel/core/intelligence";

/**
 * Brand kits, kept on this device and shared by the Graphics panel, the Create panel and the assistant.
 * The active kit's name, colours and font are also written to the three storage keys the editor used when there was a
 * single brand, so a brand made before kits existed is picked up and older code keeps reading the right values.
 */
export interface BrandKit {
  readonly id: string;
  readonly name: string;
  /** Primary, dark, light, muted. */
  readonly colors: readonly string[];
  readonly font: string;
  readonly ctaText: string;
  readonly website: string;
  /** How the brand likes to be edited, in the user's words. Passed to the assistant as a preference. */
  readonly guidelines: string;
  readonly captionStyle: CaptionAnimationStyle | null;
  readonly logo: { readonly name: string; readonly dataUrl: string } | null;
}
export type BrandPatch = Partial<Omit<BrandKit, "id">>;

export const DEFAULT_BRAND_COLORS: readonly string[] = ["#34D399", "#111318", "#FFFFFF", "#8A8F98"];
const KEYS = { name: "openreel-brand-name", colors: "openreel-brand-colors", font: "openreel-brand-font" } as const;
const KITS_KEY = "openreel-brand-kits";
const CAPTION_STYLES: readonly string[] = ["none", "word-highlight", "word-by-word", "karaoke", "bounce", "typewriter"];
export const MAX_BRAND_KITS = 20;
/** Roughly 700 KB of image; logos are scaled down to fit well below this. */
const MAX_LOGO_CHARS = 950_000;

const read = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string): boolean => { try { localStorage.setItem(key, value); return true; } catch { return false; } };
const json = (text: string | null): unknown => { try { return JSON.parse(text ?? "null"); } catch { return null; } };
const isColors = (value: unknown): value is string[] => Array.isArray(value) && value.length === 4 && value.every((c) => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c));
const line = (value: unknown, max: number): string => (typeof value === "string" ? value.slice(0, max) : "");
const blank = (id: string, name = ""): BrandKit => ({ id, name, colors: DEFAULT_BRAND_COLORS, font: "Inter", ctaText: "", website: "", guidelines: "", captionStyle: null, logo: null });

function parseKit(value: unknown): BrandKit | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== "string" || !v.id) return null;
  const logo = v.logo as { name?: unknown; dataUrl?: unknown } | null | undefined;
  return {
    id: v.id, name: line(v.name, 80), colors: isColors(v.colors) ? v.colors : DEFAULT_BRAND_COLORS, font: line(v.font, 80) || "Inter",
    ctaText: line(v.ctaText, 120), website: line(v.website, 200), guidelines: line(v.guidelines, 1000),
    captionStyle: typeof v.captionStyle === "string" && CAPTION_STYLES.includes(v.captionStyle) ? v.captionStyle as CaptionAnimationStyle : null,
    logo: typeof logo?.name === "string" && typeof logo.dataUrl === "string" && logo.dataUrl.startsWith("data:image/") && logo.dataUrl.length <= MAX_LOGO_CHARS ? { name: logo.name.slice(0, 120), dataUrl: logo.dataUrl } : null,
  };
}

function load(): { kits: BrandKit[]; activeId: string; configured: boolean } {
  const saved = json(read(KITS_KEY)) as { kits?: unknown; activeId?: unknown } | null;
  const kits = (Array.isArray(saved?.kits) ? saved.kits.map(parseKit).filter((k): k is BrandKit => !!k) : []).slice(0, MAX_BRAND_KITS);
  const legacy = { name: read(KEYS.name), colors: json(read(KEYS.colors)), font: read(KEYS.font) };
  const configured = kits.length > 0 || Object.values(KEYS).some((key) => read(key) !== null);
  if (!kits.length) kits.push(blank("brand"));
  const activeId = kits.some((k) => k.id === saved?.activeId) ? saved!.activeId as string : kits[0].id;
  return {
    configured, activeId,
    kits: kits.map((kit) => (kit.id !== activeId ? kit : {
      ...kit, ...(legacy.name !== null ? { name: legacy.name } : {}), ...(isColors(legacy.colors) ? { colors: legacy.colors } : {}), ...(legacy.font ? { font: legacy.font } : {}),
    })),
  };
}

interface BrandState {
  kits: readonly BrandKit[];
  activeId: string;
  /** The user has set up a brand. Until then nothing applies it. */
  configured: boolean;
  /** False when the browser refused to store the last change. */
  saved: boolean;
  /** Read storage again, e.g. when a panel opens. */
  load: () => void;
  update: (patch: BrandPatch) => void;
  add: (name: string) => string | null;
  select: (id: string) => void;
  remove: (id: string) => void;
}

export const useBrandStore = create<BrandState>()((set, get) => {
  const save = (kits: readonly BrandKit[], activeId: string) => {
    const active = kits.find((k) => k.id === activeId)!;
    const saved = [
      write(KITS_KEY, JSON.stringify({ kits, activeId })), write(KEYS.name, active.name), write(KEYS.colors, JSON.stringify(active.colors)), write(KEYS.font, active.font),
    ].every(Boolean);
    set({ kits, activeId, configured: true, saved });
  };
  return {
    ...load(), saved: true,
    load: () => set(load()),
    update: (patch) => { const { kits, activeId } = get(); save(kits.map((k) => (k.id === activeId ? parseKit({ ...k, ...patch }) ?? k : k)), activeId); },
    add: (name) => {
      const { kits } = get();
      if (kits.length >= MAX_BRAND_KITS) return null;
      const kit = blank(`brand-${crypto.randomUUID()}`, name.trim().slice(0, 80));
      save([...kits, kit], kit.id);
      return kit.id;
    },
    select: (id) => { const { kits } = get(); if (kits.some((k) => k.id === id)) save(kits, id); },
    remove: (id) => {
      const { kits, activeId } = get();
      const left = kits.filter((k) => k.id !== id);
      if (left.length === kits.length) return;
      if (left.length) { save(left, id === activeId ? left[0].id : activeId); return; }
      try { for (const key of [KITS_KEY, ...Object.values(KEYS)]) localStorage.removeItem(key); } catch { /* Nothing was stored. */ }
      set({ kits: [blank("brand")], activeId: "brand", configured: false, saved: true });
    },
  };
});

export const activeBrand = (state: Pick<BrandState, "kits" | "activeId"> = useBrandStore.getState()): BrandKit => state.kits.find((k) => k.id === state.activeId) ?? state.kits[0];

/** Colours and font a generated cut takes from the brand. */
export const brandLook = (kit: BrandKit): FirstCutLook => ({ accentColor: kit.colors[0], textColor: kit.colors[2], fontFamily: kit.font });

/** Shrink a chosen picture to a logo that is quick to load and small enough to keep in browser storage. */
export async function readLogo(file: File, maxEdge = 640): Promise<NonNullable<BrandKit["logo"]>> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image for the logo.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => { throw new Error("This image could not be read."); });
    const width = image.naturalWidth || maxEdge, height = image.naturalHeight || maxEdge;
    const scale = Math.min(1, maxEdge / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/png");
    if (dataUrl.length > MAX_LOGO_CHARS) throw new Error("This logo is too detailed to store. Use a simpler image.");
    return { name: `${file.name.replace(/\.[^.]+$/, "")}.png`, dataUrl };
  } finally { URL.revokeObjectURL(url); }
}

function logoFile(kit: BrandKit): File | null {
  if (!kit.logo) return null;
  const bytes = Uint8Array.from(atob(kit.logo.dataUrl.slice(kit.logo.dataUrl.indexOf(",") + 1)), (c) => c.charCodeAt(0));
  return new File([bytes], kit.logo.name, { type: "image/png" });
}

/** The brand logo as a media item of this project, if it has been added. */
export function findBrandLogo(project: Pick<Project, "mediaLibrary">, kit: BrandKit = activeBrand()): MediaItem | null {
  const file = logoFile(kit);
  return (file && project.mediaLibrary.items.find((m) => m.type === "image" && !m.isPlaceholder && m.name === file.name && m.metadata.fileSize === file.size)) || null;
}

/** Make sure the project holds the brand logo, and return its media id. Adding media is not an edit, so there is nothing to undo. */
export async function ensureBrandLogo(kit: BrandKit = activeBrand()): Promise<string | null> {
  const file = logoFile(kit);
  if (!file) return null;
  const { useProjectStore } = await import("./project-store");
  const project = useProjectStore.getState().project;
  const existing = findBrandLogo(project, kit);
  if (existing) return existing.id;
  const known = new Set(project.mediaLibrary.items.map((m) => m.id));
  const result = await useProjectStore.getState().importMedia(file);
  if (!result.success) throw new Error(result.error?.message ?? "The logo could not be added to the project.");
  return useProjectStore.getState().project.mediaLibrary.items.find((m) => !known.has(m.id) && m.name === file.name)?.id ?? null;
}
