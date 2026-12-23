import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { E2E_FFMPEG } from "./env";
import { importInput, serveLocalPersonModel } from "./helpers";

/**
 * Vertical cuts from wide footage with the real person detector: someone at the edge of the picture, whom a centred
 * crop would miss, and someone who crosses it. Needs a square, evenly lit photo of one person, which this repository
 * does not ship: OPENREEL_E2E_PERSON_IMAGE=<file>. The photo is only placed in a wide frame, not altered.
 */
const PHOTO = process.env.OPENREEL_E2E_PERSON_IMAGE;
const DIR = join(tmpdir(), "openreel-people-e2e");
const SIZE = 600, WIDTH = 1280;
// Wide footage that fills a 1920 px tall frame is 3413 px wide, of which 1080 px show.
const DRAWN = (1920 * 16) / 9, VISIBLE = 1080 / DRAWN;

/** The photo on a plain wall, with its left edge at `x`, an ffmpeg expression of time. */
function footage(name: string, x: string, seconds: number): string {
  mkdirSync(DIR, { recursive: true });
  const out = join(DIR, name);
  execFileSync(E2E_FFMPEG, ["-y", "-v", "error", "-loop", "1", "-i", PHOTO!, "-filter_complex",
    `color=c=0x7a8088:s=${WIDTH}x720:r=30[wall];[0:v]scale=${SIZE}:${SIZE},fps=30[p];[wall][p]overlay=x='${x}':y=120:eval=frame,format=yuv420p[v]`,
    "-map", "[v]", "-t", String(seconds), "-c:v", "libx264", "-crf", "18", out]);
  return out;
}

test("a vertical cut keeps a person at the edge in the picture and follows one who moves", async ({ page }, testInfo) => {
  test.skip(!PHOTO, "set OPENREEL_E2E_PERSON_IMAGE to a photo of a person");
  test.setTimeout(280_000);
  const stopServer = await serveLocalPersonModel(page);
  try {
    await page.addInitScript(() => {
      localStorage.setItem("openreel-onboarding-complete", "true");
      localStorage.setItem("openreel-mograph-tour-complete", "true");
    });
    await page.goto("/");
    await page.getByRole("button", { name: /Horizontal/ }).click();
    await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
    // "before" plays first: the still person, then the one who moves from left to right at 110 px a second.
    await importInput(page).setInputFiles([footage("before-still.mp4", String(WIDTH - SIZE), 4), footage("after-moving.mp4", "20+t*110", 6)]);
    await expect.poll(() => page.evaluate(() => (window as any).__openreelE2E.project.getState().project.mediaLibrary.items.filter((m: any) => m.type === "video" && !m.isPlaceholder).length), { timeout: 60_000 }).toBe(2);

    await page.getByRole("button", { name: "Create", exact: true }).first().click();
    await page.getByLabel("Length in seconds").fill("8");
    await page.getByRole("radio", { name: "Calm" }).click();
    await expect(page.getByRole("switch", { name: "Keep people in frame" })).toBeChecked();
    await page.getByRole("button", { name: "Make first cut" }).click();
    const result = page.getByTestId("create-result");
    await expect(result).toBeVisible({ timeout: 200_000 });
    await expect(result).toContainText(/Framed around people in \d+ shots/);

    const { clips, media, settings } = await page.evaluate(() => {
      const { project } = (window as any).__openreelE2E.project.getState();
      return { settings: project.settings, clips: project.timeline.tracks.flatMap((t: any) => t.clips), media: Object.fromEntries(project.mediaLibrary.items.map((m: any) => [m.id, m.name])) };
    });
    expect(settings).toMatchObject({ width: 1080, height: 1920 });
    const seen = new Set<string>();
    for (const clip of clips) {
      const name = media[clip.mediaId] as string;
      const keys = clip.keyframes.filter((k: any) => k.property === "position.x");
      const crops = keys.length ? keys.map((k: any) => ({ time: k.time, x: k.value })) : [0, clip.duration].map((time) => ({ time, x: clip.transform.position.x }));
      for (const { time, x } of crops) {
        const left = name.startsWith("before") ? WIDTH - SIZE : 20 + (clip.inPoint + time) * 110;
        const person = (left + SIZE * 0.47) / WIDTH, crop = 0.5 - x / DRAWN;
        // At the edge of the footage the crop cannot be centred on the person any more, but has to reach them.
        const wanted = Math.min(1 - VISIBLE / 2, Math.max(VISIBLE / 2, person));
        console.log(`${name} at ${(clip.inPoint + time).toFixed(2)} s: person ${person.toFixed(2)}, crop ${crop.toFixed(2)}`);
        expect(Math.abs(crop - wanted), `${name}: crop centre ${crop.toFixed(2)}, person ${person.toFixed(2)}`).toBeLessThan(VISIBLE / 4);
      }
      seen.add(name);
    }
    expect([...seen].sort()).toEqual(["after-moving.mp4", "before-still.mp4"]);
    await page.locator('canvas[aria-label^="Program frame"]').screenshot({ path: testInfo.outputPath("program.png") });
  } finally { stopServer(); }
});
