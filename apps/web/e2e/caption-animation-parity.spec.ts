import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { E2E_FFMPEG } from "./env";
import { seek, snapStable } from "./helpers";

/**
 * Word-by-word captions are part of the picture, so the file has to show the same word lit at the same moment as the
 * preview. Every animation style is compared between the program monitor and the export renderer, then one short file
 * is exported and its frames are checked for the highlight moving along the line.
 */
const PROGRAM = 'canvas[aria-label^="Program frame"]';
const STYLES = ["word-highlight", "word-by-word", "karaoke", "bounce", "typewriter"] as const;
const W = 640, H = 360;

async function openWithCaption(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Horizontal/ }).click();
  await page.locator(PROGRAM).waitFor({ timeout: 60_000 });
  await page.evaluate(async ([width, height]) => {
    const e = (window as any).__openreelE2E;
    for (let i = 0; i < 100 && !e.engine.getState().videoEngine; i++) await new Promise((r) => setTimeout(r, 100));
    await e.project.getState().updateSettings({ width, height });
    const added = await e.project.getState().executeAction({ type: "subtitle/add", id: "add-cue", timestamp: Date.now(), params: { text: "Clean windows today", startTime: 0, endTime: 1.5 } });
    if (!added.success) throw new Error(added.error?.message);
  }, [W, H] as const);
  await restyle(page, {
    words: ["Clean", "windows", "today"].map((text, i) => ({ text, startTime: i * 0.5, endTime: (i + 1) * 0.5 })),
    style: { fontFamily: "Inter", fontSize: 40, color: "#ffffff", backgroundColor: "transparent", position: "center", highlightColor: "#ff6a00" },
  });
}

/** Change the one caption cue through the store and wait until the project has it. */
async function restyle(page: Page, updates: Record<string, unknown>): Promise<void> {
  await page.evaluate((changes) => {
    const store = (window as any).__openreelE2E.project.getState();
    store.updateSubtitle(store.project.timeline.subtitles[0].id, changes);
  }, updates);
  await expect.poll(() => page.evaluate(() => (window as any).__openreelE2E.project.getState().project.timeline.subtitles[0])).toMatchObject(updates);
}

/**
 * Pixels that differ clearly between the program monitor and the export renderer, how much is drawn at all, and how far
 * the exported picture has moved on since the previous call: a caption drawn static would not move.
 */
async function compare(page: Page, time: number): Promise<{ different: number; ink: number; moved: number }> {
  await seek(page, time);
  await snapStable(page, "caption");
  return page.evaluate(async ([selector, t, width, height]) => {
    const read = (source: CanvasImageSource) => {
      const g = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true })!;
      g.fillStyle = "#000";
      g.fillRect(0, 0, width, height);
      g.drawImage(source, 0, 0, width, height);
      return g.getImageData(0, 0, width, height).data;
    };
    const e = (window as any).__openreelE2E;
    const preview = read(document.querySelector(selector) as HTMLCanvasElement);
    const frame = await e.engine.getState().videoEngine.renderFrame(e.project.getState().getFullProject(), t, width, height);
    const exported = read(frame.image);
    const w = window as unknown as { __previous?: Uint8ClampedArray };
    const previous = w.__previous ?? exported;
    w.__previous = exported;
    let different = 0, ink = 0, moved = 0;
    for (let i = 0; i < preview.length; i += 4) {
      if (Math.abs(previous[i] - exported[i]) + Math.abs(previous[i + 1] - exported[i + 1]) + Math.abs(previous[i + 2] - exported[i + 2]) > 60) moved++;
      const d = Math.max(Math.abs(preview[i] - exported[i]), Math.abs(preview[i + 1] - exported[i + 1]), Math.abs(preview[i + 2] - exported[i + 2]));
      if (d > 40) different++;
      if (exported[i] > 60) ink++;
    }
    return { different: different / (width * height), ink, moved };
  }, [PROGRAM, time, W, H] as const);
}

test("animated captions look the same in the preview, the export renderer and the exported file", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await openWithCaption(page);
  for (const style of STYLES) {
    await restyle(page, { animationStyle: style });
    for (const time of [0.2, 0.7, 1.2]) {
      const { different, ink, moved } = await compare(page, time);
      expect(ink, `${style} draws text at ${time} s`).toBeGreaterThan(200);
      expect(different, `${style} at ${time} s`).toBeLessThan(0.002);
      if (time > 0.2) expect(moved, `${style} moves on by ${time} s`).toBeGreaterThan(200);
    }
  }

  await restyle(page, { animationStyle: "word-highlight" });
  await page.getByRole("button", { name: "Export", exact: true }).first().click();
  const download = page.waitForEvent("download", { timeout: 180_000 });
  await page.getByRole("dialog").getByRole("button", { name: "Export Video", exact: true }).last().click();
  const file = testInfo.outputPath("captions.mp4");
  await (await download).saveAs(file);
  // Where the highlight colour sits across the line, as a share of the width: it moves right, word by word.
  const highlightAt = (time: number): number => {
    const rgb = execFileSync(E2E_FFMPEG, ["-v", "error", "-ss", String(time), "-i", file, "-frames:v", "1", "-vf", `scale=${W}:${H}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
    let sum = 0, count = 0;
    for (let i = 0; i < rgb.length; i += 3) if (rgb[i] > 180 && rgb[i + 1] > 60 && rgb[i + 1] < 150 && rgb[i + 2] < 80) { sum += (i / 3) % W; count++; }
    expect(count, `highlighted pixels in the file at ${time} s`).toBeGreaterThan(100);
    return sum / count / W;
  };
  const [first, second, third] = [0.2, 0.7, 1.2].map(highlightAt);
  expect(first).toBeLessThan(second - 0.05);
  expect(second).toBeLessThan(third - 0.05);
});
