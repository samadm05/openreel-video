import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { openEditor, seek, settle } from "./helpers";

/**
 * Phone clips are HEVC, often 10-bit, with a sound track that every browser plays. Where the browser has no HEVC
 * decoder, a short one is converted on import and a long one is refused at export. Neither may end as a black video.
 */
const ffmpeg = (args: string[], options: { maxBuffer?: number } = {}) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], options);

function phoneClip(path: string, size: string, seconds: number): string {
  ffmpeg(["-f", "lavfi", "-i", `testsrc2=s=${size}:r=30:d=${seconds}`, "-f", "lavfi", "-i", `sine=d=${seconds}`,
    "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error", "-pix_fmt", "yuv420p10le", "-tag:v", "hvc1", "-c:a", "aac", path]);
  return path;
}

/** Average brightness of one frame, 0 to 255. */
function brightness(path: string, at: number): number {
  const grey = ffmpeg(["-ss", String(at), "-i", path, "-frames:v", "1", "-vf", "scale=64:36", "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 20 });
  return grey.reduce((sum, value) => sum + value, 0) / grey.length;
}

const smallSequence = (page: Page) => page.evaluate(async () => {
  const { project } = (window as unknown as { __openreelE2E: { project: { getState(): { updateSettings(s: object): Promise<unknown> } } } }).__openreelE2E;
  await project.getState().updateSettings({ width: 640, height: 360 });
});

async function startExport(page: Page): Promise<void> {
  await seek(page, 0);
  await page.getByRole("button", { name: "Export", exact: true }).first().click();
  await settle(page, 1500);
  await page.getByRole("button", { name: "Export Video" }).last().click();
}

// A service worker would fetch the converter itself, past the local copy that serveLocalFfmpegCore answers with.
test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  const plays = await page.evaluate(async () => (await VideoDecoder.isConfigSupported({ codec: "hvc1.2.4.L93.B0", codedWidth: 640, codedHeight: 360 })).supported);
  test.skip(plays === true, "this browser decodes HEVC, so nothing has to be converted");
});

test("a short phone clip is converted on import, and the export shows its picture", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const clip = phoneClip(testInfo.outputPath("phone.mov"), "640x360", 2);
  await openEditor(page, clip);
  await expect(page.getByText("OpenReel made an H.264 copy").first()).toBeVisible();
  await smallSequence(page);
  const download = page.waitForEvent("download", { timeout: 150_000 });
  await startExport(page);
  const out = testInfo.outputPath("out.mp4");
  await (await download).saveAs(out);
  expect(brightness(clip, 1)).toBeGreaterThan(60);
  expect(Math.abs(brightness(out, 1) - brightness(clip, 1))).toBeLessThan(8);
});

test("a long phone clip says why it has no picture, and its export is refused", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await openEditor(page, phoneClip(testInfo.outputPath("long.mov"), "1280x720", 30));
  await expect(page.getByText("This video can't be previewed here").first()).toBeVisible();
  await smallSequence(page);
  let downloads = 0;
  page.on("download", () => { downloads++; });
  await startExport(page);
  await expect(page.getByText(/cannot decode the picture of long\.mov/).first()).toBeAttached({ timeout: 60_000 });
  expect(downloads).toBe(0);
});
