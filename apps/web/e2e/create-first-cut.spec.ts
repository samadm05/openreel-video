import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_FFMPEG, E2E_FFPROBE } from "./env";
import { importInput, seek, serveLocalFfmpegCore, settle, snapStable } from "./helpers";

/**
 * From raw footage to ads, through the Create panel. The footage is synthetic: a "talking" clip (tone bursts where
 * there is speech), a dark clip, a bright clip and a click track. The speech model cannot be downloaded in CI, so the
 * talk's transcript is imported the way a user can; everything else (decoding, shot and sound analysis, beat
 * detection, planning, building, undo, export) is the shipped code.
 */
const DIR = join(tmpdir(), "openreel-create-e2e");
const LINES = [
  "Did you know dirty windows can make your whole house look ten years older?",
  "Um, so, we are a local family business and we clean every window by hand.",
  "We use pure water so there are no streaks and no spots left behind.",
  "Let me say that again.",
  "Most homes take us less than two hours from start to finish.",
  "Look at the difference before and after on this kitchen window.",
  "We also clean the frames and the sills at no extra cost.",
  "You pay nothing until you have checked every single window yourself.",
  "Our customers tell us the light in their rooms feels completely new.",
  "Call us today and get your free quote.",
];
const WORD = 0.32, PAUSE = 1.1;
function talk() {
  let at = 1;
  const segments = LINES.map((text) => {
    const words = text.split(" ").map((word) => ({ word, start: Number(at.toFixed(3)), end: Number((at += WORD).toFixed(3)) }));
    at += PAUSE;
    return { speaker: "Owner", words };
  });
  return { segments, duration: Math.ceil(at) };
}
const TALK = talk();
const FILES = { talk: join(DIR, "owner-talk.mp4"), before: join(DIR, "before-dirty-window.mp4"), after: join(DIR, "after-clean-window.mp4"), music: join(DIR, "music.wav") };

test.beforeAll(() => {
  mkdirSync(DIR, { recursive: true });
  const make = (file: string, args: string[]) => { if (!existsSync(file)) execFileSync(E2E_FFMPEG, ["-y", "-v", "error", ...args, file]); };
  const x264 = ["-c:v", "libx264", "-preset", "veryfast", "-g", "30", "-pix_fmt", "yuv420p", "-c:a", "aac"];
  const speaking = TALK.segments.map((s) => `between(t,${s.words[0].start},${s.words.at(-1)!.end})`).join("+");
  make(FILES.talk, ["-f", "lavfi", "-i", `color=c=0x3a5a7a:size=640x360:rate=30:duration=${TALK.duration}`, "-f", "lavfi", "-i", `aevalsrc=exprs='0.25*sin(2*PI*180*t)*(${speaking})':s=48000:d=${TALK.duration}`,
    "-vf", "drawbox=x='260+20*sin(t*3)':y=90:w=120:h=180:color=0xd9a066:t=fill", ...x264, "-shortest"]);
  make(FILES.before, ["-f", "lavfi", "-i", "color=c=0x4a4030:size=640x360:rate=30:duration=7", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=7", "-vf", "noise=alls=30:allf=t", ...x264, "-shortest"]);
  make(FILES.after, ["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=7", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=7", ...x264, "-shortest"]);
  make(FILES.music, ["-f", "lavfi", "-i", "aevalsrc=exprs='0.5*sin(2*PI*110*t)*exp(-18*mod(t,0.5))':s=48000:d=40"]);
});

const state = (page: Page) => page.evaluate(() => {
  const project = (window as any).__openreelE2E.project.getState().getFullProject();
  const describe = (s: any) => ({
    id: s.id, name: s.name, width: s.settings.width, height: s.settings.height, duration: s.timeline.duration,
    tracks: s.timeline.tracks.map((t: any) => ({ name: t.name, clips: t.clips.map((c: any) => ({ mediaId: c.mediaId, start: c.startTime, duration: c.duration, inPoint: c.inPoint })) })),
    captions: s.timeline.subtitles.map((c: any) => ({ start: c.startTime, end: c.endTime, text: c.text, highlight: c.style?.highlightColor, words: c.words?.length ?? 0 })),
    titles: (project.textClips ?? []).filter((c: any) => s.timeline.tracks.some((t: any) => t.id === c.trackId)).map((c: any) => ({ text: c.text, start: c.startTime, end: c.startTime + c.duration, box: c.style.backgroundBox?.color })),
  });
  const active = { id: project.activeSequenceId, name: "", settings: project.settings, timeline: project.timeline };
  const all = (project.sequences ?? []).map((s: any) => describe(s.id === project.activeSequenceId ? { ...active, name: s.name } : s));
  return { active: describe(active), sequences: all as ReturnType<typeof describe>[], media: project.mediaLibrary.items.map((m: any) => ({ id: m.id, name: m.name, size: m.metadata.fileSize })) };
});

/** Open an empty project holding these files, with the talk's transcript imported. */
async function openWithFootage(page: Page, files: string[]) {
  await page.getByRole("button", { name: "Media", exact: true }).click();
  await importInput(page).setInputFiles(files);
  await page.getByLabel(`Select media ${files.at(-1)!.split("/").at(-1)}`).waitFor({ timeout: 90_000 });
  await page.getByLabel("Select media owner-talk.mp4").dblclick();
  await page.getByTestId("source-transcript-toggle").click();
  await page.getByTestId("source-transcript-import-input").setInputFiles({ name: "talk.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ language: "en", segments: TALK.segments })) });
  await expect(page.locator("[data-word-index]").first()).toBeVisible();
}
async function newProject(page: Page) {
  await serveLocalFfmpegCore(page);
  await page.addInitScript(() => { localStorage.setItem("openreel-onboarding-complete", "true"); localStorage.setItem("openreel-mograph-tour-complete", "true"); });
  await page.goto("/");
  await page.getByRole("button", { name: /Horizontal/ }).click();
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
}

/** The picture as 54×96 RGB, so preview and export can be compared without caring about encoder noise. */
const previewThumb = async (page: Page, time: number): Promise<number[]> => {
  await seek(page, time);
  await snapStable(page, "thumb");
  return page.evaluate(() => {
    const small = document.createElement("canvas");
    small.width = 54; small.height = 96;
    const g = small.getContext("2d", { willReadFrequently: true })!;
    g.imageSmoothingQuality = "high";
    g.drawImage(document.querySelector('canvas[aria-label^="Program frame"]') as HTMLCanvasElement, 0, 0, 54, 96);
    return Array.from(g.getImageData(0, 0, 54, 96).data).filter((_, i) => i % 4 !== 3);
  });
};
const exportThumb = (file: string, time: number): number[] =>
  Array.from(execFileSync(E2E_FFMPEG, ["-v", "error", "-ss", String(time), "-i", file, "-frames:v", "1", "-vf", "scale=54:96:flags=area", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]));
const difference = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;

test("one long recording becomes separate captioned shorts, and the recording stays as it was", async ({ page }) => {
  test.setTimeout(180_000);
  await newProject(page);
  await openWithFootage(page, [FILES.talk]);
  const media = (await state(page)).media;
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("tab", { name: "Shorts" }).click();
  await page.getByRole("spinbutton", { name: "Clips" }).fill("2");
  await page.getByRole("spinbutton", { name: "Shortest, s" }).fill("6");
  await page.getByRole("spinbutton", { name: "Longest, s" }).fill("16");
  await page.getByRole("button", { name: "Find and make shorts" }).click();
  const result = page.getByTestId("create-result");
  await expect(result).toBeVisible({ timeout: 90_000 });
  const made = await state(page);
  expect(made.media).toEqual(media);
  expect(made.sequences).toHaveLength(2);
  const spans = made.sequences.map((short) => {
    expect([short.width, short.height]).toEqual([1080, 1920]);
    expect(short.duration).toBeGreaterThan(5);
    expect(short.duration).toBeLessThanOrEqual(16.5);
    expect(short.captions.length).toBeGreaterThan(2);
    const clips = short.tracks.find((t: any) => t.name === "Main")!.clips;
    clips.reduce((end: number, clip: any) => { expect(Math.abs(clip.start - end)).toBeLessThan(0.034); return clip.start + clip.duration; }, 0);
    return [clips[0].inPoint, clips.at(-1).inPoint + clips.at(-1).duration];
  }).sort((a, b) => a[0] - b[0]);
  // Two different passages, not the same one twice.
  expect(spans[1][0]).toBeGreaterThanOrEqual(spans[0][1] - 0.1);
  await page.evaluate(() => (window as any).__openreelE2E.project.getState().undo());
  expect((await state(page)).active.tracks.flatMap((t: any) => t.clips)).toEqual([]);
});

test("raw footage becomes three branded 30-second vertical ads that stay editable, undo, export and reopen", async ({ page }, testInfo) => {
  // Software rendering takes many minutes for a 30-second 1080×1920 export, so that part is opt-in: OPENREEL_E2E_EXPORT_AD=1.
  test.setTimeout(process.env.OPENREEL_E2E_EXPORT_AD === "1" ? 1_800_000 : 240_000);
  await newProject(page);

  // With nothing imported, Create says what to do instead of offering a button that cannot work.
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText(/^Add your clips first/)).toBeVisible();
  await openWithFootage(page, Object.values(FILES));

  // The brand: name, colour, and a call to action that the Create panel picks up.
  await page.getByRole("button", { name: "Graphics", exact: true }).click();
  await page.getByRole("tab", { name: "Brand" }).click();
  await page.getByLabel("Brand name").fill("Clearview");
  await page.getByLabel("Call to action").fill("Get your free quote");
  await page.evaluate(() => localStorage.setItem("openreel-brand-colors", JSON.stringify(["#FF6A00", "#111318", "#FFFFFF", "#8A8F98"])));

  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByLabel("What is this video for?").fill("Window cleaning ad for homeowners: before and after, free quote");
  await page.getByRole("spinbutton", { name: "Versions" }).fill("3");
  await page.getByLabel("Opening titles, one per version").fill("Your windows age your house\nTwo hours. Every window.\nStill cleaning them yourself?");
  await expect(page.getByLabel("Call to action at the end")).toHaveValue("Get your free quote");
  await page.getByRole("combobox", { name: "Music" }).click();
  await page.getByRole("option", { name: "music.wav" }).click();
  await expect(page.getByRole("switch", { name: "Use the Clearview brand" })).toBeChecked();
  // The two silent clips have no transcript. Listening needs the speech model, which this test does not have.
  await page.getByRole("switch", { name: "Listen for speech" }).click();
  await page.screenshot({ path: testInfo.outputPath("create-form.png") });
  const mediaBefore = (await state(page)).media;
  await page.getByRole("button", { name: "Make 3 versions" }).click();
  const result = page.getByTestId("create-result");
  await expect(result).toBeVisible({ timeout: 120_000 });
  await settle(page);
  await page.screenshot({ path: testInfo.outputPath("create-result.png") });

  const made = await state(page);
  expect(made.sequences).toHaveLength(3);
  expect(made.media).toEqual(mediaBefore);
  expect(made.active.id).toBe(made.sequences[0].id);
  expect(made.sequences.map((s) => s.name)).toEqual(["First cut 1", "First cut 2", "First cut 3"]);
  await expect(result).toBeInViewport();
  const media = Object.fromEntries(made.media.map((m: any) => [m.id, m.name]));
  const talkId = made.media.find((m: any) => m.name === "owner-talk.mp4").id;
  for (const cut of made.sequences) {
    expect([cut.width, cut.height]).toEqual([1080, 1920]);
    expect(cut.duration).toBeGreaterThan(22);
    expect(cut.duration).toBeLessThanOrEqual(31);
    const main = cut.tracks.find((t: any) => t.name === "Main")!.clips;
    // No gaps: each piece starts where the last one ended.
    main.reduce((end: number, clip: any) => { expect(Math.abs(clip.start - end)).toBeLessThan(0.034); return clip.start + clip.duration; }, 0);
    expect(main.filter((c: any) => c.mediaId === talkId).length).toBeGreaterThan(2);
    // The dirty window is shown before the clean one, though they were scored the other way round.
    expect(cut.tracks.find((t: any) => t.name === "Cutaways")!.clips.slice(0, 2).map((c: any) => media[c.mediaId])).toEqual(["before-dirty-window.mp4", "after-clean-window.mp4"]);
    expect(cut.tracks.find((t: any) => t.name === "Music")!.clips.length).toBeGreaterThan(0);
    expect(cut.captions.length).toBeGreaterThan(8);
    expect(cut.captions.every((c: any) => c.words > 0 && c.highlight?.toUpperCase() === "#FF6A00")).toBe(true);
    expect(cut.captions.map((c: any) => c.text).join(" ")).not.toMatch(/\bum\b|say that again/i);
    const cta = cut.titles.find((title: any) => title.text === "Get your free quote")!;
    expect(cta.box.toUpperCase()).toBe("#FF6A00");
    expect(cta.end).toBeCloseTo(cut.duration, 1);
  }
  expect(new Set(made.sequences.map((s) => s.titles.find((t: any) => t.start < 1)?.text)).size).toBe(3);
  // The versions differ in the footage they open on, not only in the title.
  expect(new Set(made.sequences.map((s) => s.tracks.find((t: any) => t.name === "Main")!.clips[0].inPoint.toFixed(1))).size).toBeGreaterThan(1);

  // Each version is its own sequence: changing one leaves the others alone.
  await result.getByRole("button", { name: "Open" }).first().click();
  await expect.poll(async () => (await state(page)).active.id).toBe(made.sequences[1].id);
  await page.evaluate(async () => { const s = (window as any).__openreelE2E.project.getState(); await s.removeClip(s.project.timeline.tracks.find((t: any) => t.name === "Music").clips[0].id); });
  const edited = await state(page);
  expect(edited.sequences[1].tracks.find((t: any) => t.name === "Music")!.clips.length).toBeLessThan(made.sequences[1].tracks.find((t: any) => t.name === "Music")!.clips.length);
  expect([edited.sequences[0], edited.sequences[2]]).toEqual([made.sequences[0], made.sequences[2]]);

  // Undo: the edit, opening version 2, then all three versions together.
  const undo = () => page.evaluate(() => (window as any).__openreelE2E.project.getState().undo());
  await undo();
  expect((await state(page)).sequences).toEqual(made.sequences);
  await undo();
  expect((await state(page)).active.id).toBe(made.sequences[0].id);
  await undo();
  const undone = await state(page);
  expect(undone.sequences.length).toBeLessThanOrEqual(1);
  expect(undone.active.tracks.flatMap((t: any) => t.clips)).toEqual([]);
  expect(undone.media).toEqual(mediaBefore);
  await expect(result.getByText("Undone")).toHaveCount(3);
  await page.evaluate(() => (window as any).__openreelE2E.project.getState().redo());
  expect((await state(page)).sequences).toEqual(made.sequences);

  if (process.env.OPENREEL_E2E_EXPORT_AD === "1") {
    // A title, the first cutaway, a caption over the talk, and the call to action.
    const cutaway = made.sequences[0].tracks.find((t: any) => t.name === "Cutaways")!.clips[0];
    const times = [1, cutaway.start + 1, cutaway.start + cutaway.duration + 1.5, made.sequences[0].duration - 1].map((t) => Math.round(t * 30) / 30);
    const previews: number[][] = [];
    for (const time of times) previews.push(await previewThumb(page, time));
    await page.getByRole("button", { name: "Export", exact: true }).first().click();
    const dialog = page.getByRole("dialog");
    const download = page.waitForEvent("download", { timeout: 1_500_000 });
    await dialog.getByRole("button", { name: "Export Video", exact: true }).last().click();
    const file = testInfo.outputPath("ad.mp4");
    await (await download).saveAs(file);
    const probe = JSON.parse(execFileSync(E2E_FFPROBE, ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], { encoding: "utf8" }));
    expect(probe.streams.find((s: any) => s.codec_type === "video")).toMatchObject({ width: 1080, height: 1920 });
    expect(Math.abs(Number(probe.format.duration) - made.sequences[0].duration)).toBeLessThan(0.15);
    expect(probe.streams.some((s: any) => s.codec_type === "audio")).toBe(true);
    const differences = times.map((time, i) => difference(previews[i], exportThumb(file, time)));
    console.log(`preview/export difference out of 255 at ${times.map((t) => t.toFixed(2)).join(", ")} s: ${differences.map((d) => d.toFixed(2)).join(", ")}`);
    for (const d of differences) expect(d).toBeLessThan(8);
    await page.keyboard.press("Escape");
  }

  // Save, close and reopen: every version, its captions and its footage come back.
  const saved = await state(page);
  const projectId = await page.evaluate(async () => { const s = (window as any).__openreelE2E.project.getState(); await s.forceSave(); return s.project.id; });
  await page.reload();
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 }).catch(() => undefined);
  const recovered = await page.evaluate(async (id) => {
    const store = (window as any).__openreelE2E.project;
    store.setState({ project: { ...store.getState().project, id } });
    const saves = await store.getState().checkForRecovery();
    return saves.length ? store.getState().recoverFromAutoSave(saves[0].id) : null;
  }, projectId);
  expect(recovered).toBe(true);
  expect(await state(page)).toEqual(saved);
  const missing = await page.evaluate(() => (window as any).__openreelE2E.project.getState().project.mediaLibrary.items.filter((m: any) => m.isPlaceholder || !m.blob).length);
  expect(missing).toBe(0);
});
