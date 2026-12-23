import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { E2E_FFMPEG, E2E_FFPROBE } from "./env";
import { clipsOf, openEditor, readState, settle, shape } from "./helpers";

/**
 * The assistant working on real footage with "Review first" on. The model is scripted (no provider is contacted),
 * but everything it calls is real: shots are found by decoding the video, and the cut, its preview, undo and the
 * exported file all come from the shipped engine. The fixture is a test pattern, plain red, then colour bars.
 */
type Call = [name: string, input: (previous: any) => object];
async function scriptModel(page: Page, turns: Call[][]): Promise<{ results: any[] }> {
  const seen = { results: [] as any[] };
  let turn = 0, step = 0;
  await page.route("https://fixture.invalid/v1/chat/completions", async (route) => {
    const last = route.request().postDataJSON().messages.at(-1);
    const previous = last.role === "tool" ? JSON.parse(last.content) : null;
    if (previous) seen.results.push(previous);
    const call = turns[turn]?.[step++];
    if (!call) { turn++; step = 0; }
    await route.fulfill({ json: { choices: [{
      message: call ? { role: "assistant", content: null, tool_calls: [{ id: `c${turn}-${step}`, type: "function", function: { name: call[0], arguments: JSON.stringify(call[1](previous?.data)) } }] }
        : { role: "assistant", content: "I opened on the red shot and added a title." },
      finish_reason: call ? "tool_calls" : "stop",
    }] } });
  });
  await page.evaluate(() => (window as any).__openreelE2E.aiConnection.getState().configure({ provider: "compatible", model: "fixture", baseUrl: "https://fixture.invalid/v1" }));
  return seen;
}

const CUT: Call[] = [
  ["analyze_footage", () => ({})],
  ["build_sequence", ({ media }) => {
    const [pattern, red, bars] = media[0].shots;
    const range = (shot: { start: number; end: number }, length: number) => ({ mediaId: media[0].mediaId, start: shot.start, end: Math.min(shot.end, shot.start + length) });
    return { aspectRatio: "1:1", ranges: [range(red, 1.5), range(pattern, 1), { ...range(bars, 1), overlayAt: 1.5 }], titles: [{ text: "Spotless", at: 0, duration: 1 }] };
  }],
];

test("review first: nothing changes until Apply, Discard keeps the project, and the result undoes and exports", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await openEditor(page);
  const before = await readState(page);
  const model = await scriptModel(page, [CUT, CUT]);

  await page.getByRole("button", { name: "AI Editor chat" }).first().click();
  await page.getByRole("button", { name: /^Edit approval/ }).click();
  await page.getByRole("menuitemradio", { name: /Review first/ }).click();
  await expect(page.getByRole("button", { name: "Edit approval: Review first" })).toBeVisible();

  const ask = async (text: string) => {
    await page.getByLabel("AI edit request").fill(text);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByTestId("edit-proposal")).toBeVisible({ timeout: 90_000 });
  };
  const card = page.getByTestId("edit-proposal");
  await ask("Open on the red shot and add a title");
  // Shots were found by looking at the picture: cuts at 2 s and 4 s.
  const shots = model.results[0].data.media[0].shots;
  expect(shots).toHaveLength(3);
  expect(shots[1].start).toBeCloseTo(2, 1);
  expect(shots[2].start).toBeCloseTo(4, 1);
  await expect(card.getByRole("img", { name: "Frames after the edits" })).toBeVisible({ timeout: 45_000 });
  await expect(card.getByRole("listitem").first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("proposal.png") });
  expect((await readState(page)).tracks).toEqual(before.tracks);
  await card.getByRole("radio", { name: "Before" }).click();
  await expect(card.getByRole("img", { name: "Frames before the edits" })).toBeVisible({ timeout: 45_000 });

  await card.getByRole("button", { name: "Discard" }).click();
  await expect(card).toBeHidden();
  await expect(page.getByText("Discarded. The project was not changed.")).toBeVisible();
  const declined = await readState(page);
  expect(declined.tracks).toEqual(before.tracks);
  expect(declined.historyLength).toBe(before.historyLength);

  await ask("Try again");
  await card.getByRole("button", { name: "Apply edits" }).click();
  await expect.poll(async () => clipsOf(await readState(page), "Main").length).toBe(2);
  const after = await readState(page);
  const round = (rows: number[][]) => rows.map((row) => row.map((n) => Math.round(n * 10) / 10));
  expect(round(shape(clipsOf(after, "Main")))).toEqual([[0, 1.5, 2, 3.5], [1.5, 1, 0, 1]]);
  expect(round(shape(clipsOf(after, "Cutaways")))).toEqual([[1.5, 1, 4, 5]]);
  expect(after.historyLength).toBe(before.historyLength + 1);
  await settle(page);
  await page.screenshot({ path: testInfo.outputPath("applied.png") });

  // The exported file has what the timeline says: square, 2.5 s, red first, then the colour bars over the pattern.
  await page.getByRole("button", { name: "Export", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  const download = page.waitForEvent("download", { timeout: 150_000 });
  await dialog.getByRole("button", { name: "Export Video", exact: true }).last().click();
  const file = testInfo.outputPath("review.mp4");
  await (await download).saveAs(file);
  const probe = JSON.parse(execFileSync(E2E_FFPROBE, ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], { encoding: "utf8" }));
  const video = probe.streams.find((s: any) => s.codec_type === "video");
  expect(video.width).toBe(video.height);
  expect(Number(probe.format.duration)).toBeGreaterThan(2.4);
  expect(Number(probe.format.duration)).toBeLessThan(2.7);
  expect(probe.streams.some((s: any) => s.codec_type === "audio")).toBe(true);
  const pixel = (time: number, x: number) => [...execFileSync(E2E_FFMPEG, ["-v", "error", "-ss", String(time), "-i", file, "-frames:v", "1", "-vf", `crop=8:8:iw*${x}:ih*0.12,scale=1:1,format=rgb24`, "-f", "rawvideo", "-"])];
  const [red, green] = pixel(1.25, 0.5);
  expect(red).toBeGreaterThan(200);
  expect(green).toBeLessThan(50);
  // SMPTE bars: grey on the left of the crop, so all channels are close together.
  const bars = pixel(2, 0.03);
  expect(bars[0]).toBeGreaterThan(90);

  await page.keyboard.press("Escape");
  await page.evaluate(() => (window as any).__openreelE2E.project.getState().undo());
  await expect.poll(async () => (await readState(page)).tracks).toEqual(before.tracks);
});
