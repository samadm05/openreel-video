import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { E2E_FFMPEG, E2E_FFPROBE } from "./env";
import { importInput } from "./helpers";

/**
 * A captioned cut from spoken footage with the real on-device speech model, no transcript supplied. Opt-in, because it
 * downloads the model from huggingface.co: OPENREEL_E2E_SPEECH=fast (100 MB) or accurate (760 MB, slow without a GPU).
 * The speech comes from ffmpeg's flite voice, so the true time of every sentence is known.
 */
const DIR = join(tmpdir(), "openreel-speech-e2e");
const LINES = [
  "Did you know dirty windows can make your whole house look ten years older?",
  "We are a local family business and we clean every window by hand.",
  "We use pure water so there are no streaks and no spots left behind.",
  "Most homes take us less than two hours from start to finish.",
  "We also clean the frames and the sills at no extra cost.",
  "You pay nothing until you have checked every single window yourself.",
  "Call us today and get your free quote.",
];
const GAP = 0.9;
const ff = (args: string[]) => execFileSync(E2E_FFMPEG, ["-y", "-v", "error", ...args]);

function footage() {
  mkdirSync(DIR, { recursive: true });
  let at = 1;
  const starts: number[] = [], files: string[] = [];
  LINES.forEach((line, i) => {
    const wav = join(DIR, `line${i}.wav`);
    // Without the silence that the voice adds before and after a sentence.
    const trim = "silenceremove=start_periods=1:start_threshold=-50dB";
    ff(["-f", "lavfi", "-i", `flite=text='${line}':voice=slt`, "-af", `${trim},areverse,${trim},areverse,aresample=48000`, wav]);
    starts.push(at);
    files.push(wav);
    at += Number(execFileSync(E2E_FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav]).toString()) + GAP;
  });
  const file = join(DIR, "owner-talk.mp4");
  ff([...files.flatMap((f) => ["-i", f]), "-f", "lavfi", "-i", `color=c=0x3a5a7a:size=640x360:rate=30:duration=${at}`, "-filter_complex",
    `${files.map((_, i) => `[${i}]adelay=${Math.round(starts[i] * 1000)}[a${i}]`).join(";")};${files.map((_, i) => `[a${i}]`).join("")}amix=inputs=${files.length}:normalize=0:duration=longest,apad[a]`,
    "-map", `${files.length}:v`, "-map", "[a]", "-t", String(at), "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", file]);
  // Pictures to show over the voice, with nothing but the noise of a street on them.
  const street = ["street-one", "street-two"].map((name, i) => {
    const out = join(DIR, `${name}.mp4`);
    ff(["-f", "lavfi", "-i", `testsrc2=size=640x360:rate=30:duration=6,hue=h=${i * 120}`, "-f", "lavfi", "-i", `anoisesrc=color=brown:amplitude=0.2:seed=${i + 1}:duration=6:sample_rate=48000`,
      "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", out]);
    return out;
  });
  return { file, starts, street };
}
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9 ]/g, "");

test("spoken footage becomes a captioned cut whose words are where they were said, with the other clips as pictures", async ({ page }) => {
  const model = process.env.OPENREEL_E2E_SPEECH;
  test.skip(model !== "fast" && model !== "accurate", "set OPENREEL_E2E_SPEECH to fast or accurate to download and run the speech model");
  test.setTimeout(1_200_000);
  const { file, starts, street } = footage();
  const models: string[] = [];
  page.on("worker", (worker) => { if (/whisper/.test(worker.url())) models.push(worker.url()); });
  page.on("console", (message) => { if (/Whisper/.test(message.text())) console.log(message.text().slice(0, 300)); });
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Horizontal/ }).click();
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
  await importInput(page).setInputFiles([street[0], file, street[1]]);
  for (const name of ["street-one.mp4", "owner-talk.mp4", "street-two.mp4"]) await page.getByLabel(`Select media ${name}`).waitFor({ timeout: 90_000 });
  await page.getByRole("button", { name: "Create", exact: true }).first().click();
  await page.getByLabel("Length in seconds").fill("20");
  await expect(page.getByRole("switch", { name: "Listen for speech" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Accurate" })).toBeChecked();
  if (model === "fast") await page.getByRole("radio", { name: "Fast" }).last().click();
  // Another download, and nobody is in this picture.
  await page.getByRole("switch", { name: "Keep people in frame" }).click();
  const began = Date.now();
  await page.getByRole("button", { name: "Make first cut" }).click();
  const result = page.getByTestId("create-result");
  await expect(result).toBeVisible({ timeout: 1_100_000 });
  console.log(`made in ${Math.round((Date.now() - began) / 1000)} s`);

  const { captions, clips, pictures } = await page.evaluate(() => {
    const { timeline, mediaLibrary } = (window as any).__openreelE2E.project.getState().project;
    const nameOf = (id: string) => mediaLibrary.items.find((m: any) => m.id === id).name as string;
    return {
      captions: timeline.subtitles.map((c: any) => ({ text: c.text, words: (c.words ?? []).map((w: any) => ({ text: w.text, start: w.startTime, end: w.endTime })) })),
      clips: timeline.tracks.flatMap((t: any) => t.clips).filter((c: any) => c.volume > 0).map((c: any) => ({ start: c.startTime, end: c.startTime + c.duration, inPoint: c.inPoint, name: nameOf(c.mediaId) })),
      pictures: timeline.tracks.flatMap((t: any) => t.clips).filter((c: any) => c.volume === 0).map((c: any) => nameOf(c.mediaId)),
    };
  });
  const words = captions.flatMap((c: any) => c.words) as Array<{ text: string; start: number; end: number }>;
  const text = words.map((w) => plain(w.text)).join(" ");
  console.log(text);
  expect(words.length).toBeGreaterThan(20);
  words.reduce((previous, w) => { expect(w.start).toBeGreaterThanOrEqual(previous - 0.01); expect(w.end).toBeGreaterThan(w.start); return w.start; }, 0);

  // One model for all the clips; noise is not taken for someone talking.
  expect(models).toHaveLength(1);
  expect(new Set(clips.map((c: any) => c.name))).toEqual(new Set(["owner-talk.mp4"]));
  expect(new Set(pictures)).toEqual(new Set(["street-one.mp4", "street-two.mp4"]));
  // The invitation is the end, not the opening.
  expect(text.startsWith("call us")).toBe(false);
  if (text.includes("call us today")) expect(text.indexOf("call us today")).toBeGreaterThan(text.length * 0.6);

  // Nothing twice, and every sentence that made it into the cut starts where it was said.
  const inSource = (time: number) => { const clip = clips.find((c: any) => time >= c.start - 0.001 && time < c.end); return clip ? clip.inPoint + time - clip.start : NaN; };
  let found = 0;
  LINES.forEach((line, i) => {
    const opening = plain(line).split(" ").slice(0, 4).join(" ");
    const at = words.findIndex((_, k) => words.slice(k, k + 4).map((w) => plain(w.text)).join(" ") === opening);
    if (at < 0) return;
    found += 1;
    expect(text.split(opening).length - 1, `"${opening}" once`).toBe(1);
    const heard = inSource(words[at].start);
    console.log(`"${opening}" said at ${starts[i].toFixed(2)} s, heard at ${heard.toFixed(2)} s`);
    expect(Math.abs(heard - starts[i])).toBeLessThan(0.35);
  });
  expect(found).toBeGreaterThanOrEqual(3);
  await expect(result).not.toContainText(/could not|failed/i);
});
