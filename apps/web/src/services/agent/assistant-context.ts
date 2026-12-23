import type { Project } from "@openreel/core";
import { activeBrand, findBrandLogo, useBrandStore } from "../../stores/brand-store";
import { preferencesFor } from "../../stores/assistant-memory-store";

/** The user's brand and saved preferences, for the system prompt. Empty when there is nothing to say. */
export function assistantContext(project: Pick<Project, "id" | "mediaLibrary">): string {
  const parts: string[] = [];
  const brands = useBrandStore.getState();
  if (brands.configured) {
    const kit = activeBrand(brands);
    const logo = kit.logo ? findBrandLogo(project, kit) : null;
    parts.push("The user's brand kit. Use it for cuts, titles and captions unless this request says otherwise: " + JSON.stringify({
      ...(kit.name ? { name: kit.name } : {}), accentColor: kit.colors[0], darkColor: kit.colors[1], textColor: kit.colors[2], fontFamily: kit.font,
      ...(kit.ctaText ? { ctaText: kit.ctaText } : {}), ...(kit.website ? { website: kit.website } : {}), ...(kit.captionStyle ? { captionAnimationStyle: kit.captionStyle } : {}),
      ...(logo ? { logoMediaId: logo.id } : {}), ...(kit.guidelines ? { guidelines: kit.guidelines } : {}),
    }));
  }
  const preferences = preferencesFor(project.id);
  if (preferences.length) parts.push("Preferences the user saved. Follow them unless this request says otherwise; the request always wins:\n" + preferences.map((p) => `- [${p.id}] ${p.text}`).join("\n"));
  return parts.length ? `\n\n${parts.join("\n\n")}` : "";
}
