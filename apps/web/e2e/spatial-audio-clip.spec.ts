import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { clickClip, openEditor, readState } from "./helpers";

/**
 * An iPhone with Spatial Audio on stores its sound twice: stereo AAC, and a four-channel copy ("apac") nothing but Apple's players decode.
 * The clip has to land as one clip with its own sound, and Enhance Speech has to answer on it.
 */
function iphoneClip(path: string): string {
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=3", "-f", "lavfi", "-i", "sine=frequency=220:d=3", "-f", "lavfi", "-i", "sine=frequency=330:d=3",
    "-map", "0:v", "-map", "1:a", "-map", "2:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ac:a:0", "2", "-ac:a:1", "4", path]);
  // No encoder writes this format, so the second track is renamed to it: the name is what a reader goes by.
  const file = readFileSync(path);
  const second = file.indexOf("mp4a", file.lastIndexOf("stsd"));
  expect(second).toBeGreaterThan(0);
  file.write("apac", second, "latin1");
  writeFileSync(path, file);
  return path;
}

test("a phone clip with a spatial copy of its sound is one clip, and Enhance Speech answers on it", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await openEditor(page, iphoneClip(testInfo.outputPath("phone.mov")));
  const clips = (await readState(page)).tracks.flatMap((track) => track.clips);
  expect(clips).toHaveLength(1);
  await clickClip(page, clips[0].id);
  await page.getByRole("tab", { name: "Audio", exact: true }).click();
  await page.getByTestId("enhance-speech-apply").click();
  await expect(page.getByTestId("enhance-speech-remove")).toBeVisible();
  await expect(page.getByTestId("enhance-speech-mix-note")).toContainText("Lower Mix");
  await expect(page.getByTestId("enhance-speech-failed")).toHaveCount(0);
});
