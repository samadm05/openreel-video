import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaItem } from "@openreel/core";
import { activeBrand, brandLook, DEFAULT_BRAND_COLORS, ensureBrandLogo, findBrandLogo, MAX_BRAND_KITS, readLogo, useBrandStore } from "./brand-store";
import { useProjectStore } from "./project-store";

const store = () => useBrandStore.getState();
const LOGO = { name: "mark.png", dataUrl: `data:image/png;base64,${btoa("logo-bytes")}` };

describe("brand kits", () => {
  beforeEach(() => { localStorage.clear(); store().load(); });

  it("starts unconfigured, so nothing applies a brand the user never made", () => {
    expect(store().configured).toBe(false);
    expect(activeBrand()).toMatchObject({ name: "", colors: DEFAULT_BRAND_COLORS, logo: null });
  });
  it("picks up a brand saved before kits existed, and keeps those keys current", () => {
    localStorage.setItem("openreel-brand-name", "Clearview");
    localStorage.setItem("openreel-brand-colors", JSON.stringify(["#112233", "#000000", "#ffffff", "#888888"]));
    store().load();
    expect(store().configured).toBe(true);
    expect(brandLook(activeBrand())).toEqual({ accentColor: "#112233", textColor: "#ffffff", fontFamily: "Inter" });
    store().update({ font: "Lora", ctaText: "Book now" });
    expect(localStorage.getItem("openreel-brand-font")).toBe("Lora");
    store().load();
    expect(activeBrand()).toMatchObject({ name: "Clearview", font: "Lora", ctaText: "Book now" });
  });
  it("keeps kits apart, switches between them, and forgets everything with the last one", () => {
    store().update({ name: "One", ctaText: "Call us" });
    const first = store().activeId, second = store().add("Two")!;
    expect(activeBrand()).toMatchObject({ id: second, name: "Two", ctaText: "" });
    store().select(first);
    store().load();
    expect(activeBrand()).toMatchObject({ name: "One", ctaText: "Call us" });
    store().remove(first);
    expect(activeBrand().name).toBe("Two");
    store().remove(second);
    expect(store()).toMatchObject({ configured: false });
    expect(Object.keys(localStorage).filter((k) => k.startsWith("openreel-brand"))).toEqual([]);
  });
  it("drops damaged values instead of failing, and limits how many kits there are", () => {
    localStorage.setItem("openreel-brand-kits", JSON.stringify({ activeId: "gone", kits: [null, { name: "no id" }, { id: "a", name: 4, colors: ["red"], captionStyle: "explode", logo: { name: "x", dataUrl: "https://elsewhere.example/x.png" } }] }));
    store().load();
    expect(activeBrand()).toEqual({ id: "a", name: "", colors: DEFAULT_BRAND_COLORS, font: "Inter", ctaText: "", website: "", guidelines: "", captionStyle: null, logo: null });
    while (store().kits.length < MAX_BRAND_KITS) store().add("More");
    expect(store().add("Too many")).toBeNull();
    localStorage.setItem("openreel-brand-kits", "{broken");
    expect(() => store().load()).not.toThrow();
  });
  it("says so when the browser refuses to store a change", () => {
    const spy = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    store().update({ name: "Big" });
    expect(store().saved).toBe(false);
    spy.mockRestore();
    store().update({ name: "Fits" });
    expect(store().saved).toBe(true);
  });
  it("adds the logo to a project once", async () => {
    store().update({ logo: LOGO });
    expect(activeBrand().logo).toEqual(LOGO);
    useProjectStore.getState().createNewProject("Brand");
    const importMedia = vi.fn(async (file: File) => {
      const { project } = useProjectStore.getState();
      const item = { id: "logo", name: file.name, type: "image", metadata: { fileSize: file.size } } as MediaItem;
      useProjectStore.setState({ project: { ...project, mediaLibrary: { ...project.mediaLibrary, items: [...project.mediaLibrary.items, item] } } });
      return { success: true };
    });
    useProjectStore.setState({ importMedia: importMedia as never });
    expect(await ensureBrandLogo()).toBe("logo");
    expect(await ensureBrandLogo()).toBe("logo");
    expect(importMedia).toHaveBeenCalledTimes(1);
    expect(findBrandLogo(useProjectStore.getState().project)?.id).toBe("logo");
  });
  it("only takes images as a logo", async () => {
    await expect(readLogo(new File(["x"], "notes.txt", { type: "text/plain" }))).rejects.toThrow("Choose an image");
  });
});
