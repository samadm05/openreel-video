import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { E2E_FFMPEG, E2E_FFPROBE } from "./env";
import { FILES, WORK, makeAdFootage, newProject, openWithFootage, sequenceState as state } from "./ad-footage";
import { seek, settle, snapStable } from "./helpers";

/**
 * From raw footage to ads, through the Create panel. The footage is synthetic: a "talking" clip (tone bursts where
 * there is speech), a dark clip, a bright clip and a click track. The speech model cannot be downloaded in CI, so the
 * talk's transcript is imported the way a user can; everything else (decoding, shot and sound analysis, beat
 * detection, planning, building, undo, export) is the shipped code.
 */
test.beforeAll(makeAdFootage);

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

test("a talk and enough other clips become a voice-over: the speaker, the work under the voice, the work with music, the speaker", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await newProject(page);
  await openWithFootage(page, [...Object.values(FILES), ...WORK]);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByLabel("What is this video for?").fill("Window cleaning for homeowners");
  await page.getByLabel("Length in seconds").fill("32");
  await page.getByRole("combobox", { name: "Music" }).click();
  await page.getByRole("option", { name: "music.wav" }).click();
  await page.getByRole("switch", { name: "Listen for speech" }).click();
  await page.getByRole("switch", { name: "Keep people in frame" }).click();
  await expect(page.getByRole("radio", { name: "Auto" }).last()).toBeChecked();
  await page.getByRole("button", { name: "Make first cut" }).click();
  await expect(page.getByTestId("create-result")).toBeVisible({ timeout: 150_000 });
  await settle(page);

  const made = (await state(page)), cut = made.active, talkId = made.media.find((m: any) => m.name === "owner-talk.mp4")!.id;
  expect(cut.duration).toBeGreaterThan(26);
  expect(cut.duration).toBeLessThanOrEqual(33);
  const main = cut.tracks.find((t: any) => t.name === "Main")!.clips, cover = cut.tracks.find((t: any) => t.name === "Cutaways")!.clips;
  main.reduce((end: number, clip: any) => { expect(Math.abs(clip.start - end)).toBeLessThan(0.034); return clip.start + clip.duration; }, 0);
  expect([main[0].mediaId, main.at(-1).mediaId]).toEqual([talkId, talkId]);
  // From the end of the opening line, other clips are on screen until the speaker comes back.
  const quiet = main.filter((clip: any) => clip.mediaId !== talkId);
  expect(quiet.length).toBeGreaterThan(0);
  const covered = cover.reduce((end: number, clip: any) => { expect(clip.mediaId).not.toBe(talkId); expect(Math.abs(clip.start - end)).toBeLessThan(0.034); return clip.start + clip.duration; }, cover[0].start);
  expect(cover[0].start).toBeLessThan(5.6);
  expect(Math.abs(covered - quiet[0].start)).toBeLessThan(0.1);
  // Phrases that stand still, in one place, with what the video is about in colour. None while nobody speaks.
  const silent = { from: quiet[0].start, to: quiet.at(-1).start + quiet.at(-1).duration };
  expect(cut.captions.length).toBeGreaterThan(5);
  for (const caption of cut.captions) {
    expect([caption.animation ?? "none", caption.line]).toEqual(["none", 66]);
    expect(caption.words).toBeLessThanOrEqual(8);
    expect(caption.start >= silent.to - 0.05 || caption.end <= silent.from + 0.7).toBe(true);
  }
  const key = cut.captions.find((caption: any) => caption.key.length && caption.end - caption.start > 0.6)!;
  expect(key).toBeDefined();
  await seek(page, (key.start + key.end) / 2);
  await snapStable(page, "voiceover");
  await page.screenshot({ path: testInfo.outputPath("voice-over.png") });
  // The key word is yellow in the picture, and that comes from the caption and not from the clip behind it.
  const yellow = () => page.evaluate(() => {
    const program = document.querySelector('canvas[aria-label^="Program frame"]') as HTMLCanvasElement, copy = document.createElement("canvas");
    copy.width = 540; copy.height = 960;
    const g = copy.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(program, 0, 0, 540, 960);
    const { data } = g.getImageData(0, 560, 540, 140);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 235 && Math.abs(data[i + 1] - 225) < 14 && Math.abs(data[i + 2] - 26) < 22) count += 1;
    return count;
  });
  const lit = await yellow();
  await page.evaluate((time) => {
    const store = (window as any).__openreelE2E.project.getState(), cue = store.project.timeline.subtitles.find((c: any) => c.startTime <= time && c.endTime > time);
    store.updateSubtitle(cue.id, { words: cue.words.map(({ emphasis: _emphasis, ...word }: any) => word) });
  }, (key.start + key.end) / 2);
  await settle(page);
  await snapStable(page, "voiceover-plain");
  const plain = await yellow();
  console.log(`yellow pixels with and without the key word: ${lit}, ${plain}`);
  expect(lit - plain).toBeGreaterThan(150);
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
