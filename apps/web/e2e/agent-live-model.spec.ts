import { writeFileSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { FILES, makeAdFootage, newProject, openWithFootage, sequenceState } from "./ad-footage";
import { clipsOf, openEditor, readState, settle } from "./helpers";

/**
 * The assistant driven by a real model, so it is off by default: answers differ from run to run, take time and may
 * cost money. Point it at any OpenAI-compatible server that can call tools:
 *   OPENREEL_E2E_LLM_URL=http://127.0.0.1:11434/v1 OPENREEL_E2E_LLM_MODEL=<model> [OPENREEL_E2E_LLM_KEY=<key>]
 * It asks for plain edits and checks the project, never the wording. What the model did is written to live-model.json.
 */
const { OPENREEL_E2E_LLM_URL: baseUrl, OPENREEL_E2E_LLM_MODEL: model, OPENREEL_E2E_LLM_KEY: apiKey } = process.env;
const TURN_MS = Number(process.env.OPENREEL_E2E_LLM_TURN_MS ?? 600_000);

interface Turn { asked: string; seconds: number; answer: string; error: string | null; calls: { name: string; args: unknown; status: string; said?: string }[]; usage: { inputTokens: number; outputTokens: number } }

const describeCall = (c: Turn["calls"][number]) => `  ${c.status}: ${c.name} ${JSON.stringify(c.args).slice(0, 260)} -> ${String(c.said).slice(0, 400)}`;

async function ask(page: Page, text: string): Promise<Turn> {
  const chat = () => page.evaluate(() => {
    const s = (window as any).__openreelE2E.chat.getState();
    const last = s.messages.at(-1);
    return { status: s.status, error: s.error, answer: last?.text ?? "", usage: s.usage, calls: (last?.toolCalls ?? []).map((c: any) => ({ name: c.name, args: c.args, status: c.status, said: c.result?.error?.message ?? c.result?.summary })) };
  });
  const before = (await chat()).usage, began = Date.now();
  await page.getByLabel("AI edit request").fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect.poll(async () => (await chat()).status, { timeout: 10_000 }).toBe("running");
  // Printed as it happens, so that a run which hits the time limit still shows what the model was doing.
  console.log(`\n> ${text}`);
  let shown = 0;
  const status = async () => {
    const now = await chat();
    for (; shown < now.calls.length && now.calls[shown].status !== "running"; shown++) console.log(`${Math.round((Date.now() - began) / 1000)} s ${describeCall(now.calls[shown])}`);
    return now.status;
  };
  for (;;) {
    await expect.poll(status, { timeout: TURN_MS - (Date.now() - began), intervals: [1000] }).not.toBe("running");
    if (await status() !== "awaiting_confirm") break;
    // The editor asks before it deletes something, whoever the model is.
    await page.getByRole("button", { name: "Approve", exact: true }).click();
  }
  const { status: _status, usage, ...turn } = await chat();
  await settle(page);
  return { asked: text, seconds: Math.round((Date.now() - began) / 1000), ...turn, usage: { inputTokens: usage.inputTokens - before.inputTokens, outputTokens: usage.outputTokens - before.outputTokens } };
}

/** Opens a project (one 6-second clip unless told otherwise), connects the model and returns a function that asks and keeps a record. */
async function connect(page: Page, testInfo: TestInfo, open: (page: Page) => Promise<unknown> = openEditor): Promise<{ turns: Turn[]; log: (text: string) => Promise<Turn> }> {
  test.skip(!baseUrl || !model, "set OPENREEL_E2E_LLM_URL and OPENREEL_E2E_LLM_MODEL to use a real model");
  test.setTimeout(TURN_MS * 6);
  await open(page);
  await page.evaluate((connection) => (window as any).__openreelE2E.aiConnection.getState().configure(connection), { provider: "compatible", model, baseUrl, apiKey: apiKey ?? "" });
  await page.getByRole("button", { name: "AI Editor chat" }).first().click();
  const turns: Turn[] = [];
  return { turns, log: async (text) => {
    const turn = await ask(page, text);
    turns.push(turn);
    writeFileSync(testInfo.outputPath("live-model.json"), JSON.stringify(turns, null, 2));
    console.log(`  ${turn.error ? `ERROR ${turn.error}` : turn.answer.slice(0, 600)}\n  (${turn.seconds} s, ${turn.usage.inputTokens} in, ${turn.usage.outputTokens} out)`);
    return turn;
  } };
}

/** What a viewer would notice about the open sequence. */
const cutOf = (page: Page) => page.evaluate(() => {
  const { settings, timeline, textClips } = (window as any).__openreelE2E.project.getState().project;
  return {
    portrait: settings.height > settings.width, duration: timeline.duration as number,
    shots: timeline.tracks.filter((t: any) => t.type === "video").flatMap((t: any) => t.clips).length as number,
    bars: timeline.tracks.filter((t: any) => t.type === "video").flatMap((t: any) => t.clips).filter((c: any) => !["cover", "stretch"].includes(c.transform?.fitMode) && !c.keyframes.some((k: any) => k.property.startsWith("scale"))).length as number,
    texts: (textClips ?? []).map((c: any) => ({ text: c.text as string, start: c.startTime as number, duration: c.duration as number, color: c.style?.color as string })) as { text: string; start: number; duration: number; color: string }[],
  };
});

test("a real model answers about the project, edits it, follows up, and every edit undoes", async ({ page }, testInfo) => {
  const { turns, log } = await connect(page, testInfo);
  const title = async () => (await cutOf(page)).texts.find((t) => /spotless/i.test(t.text));
  const start = await readState(page);

  // Reading changes nothing.
  const facts = await log("How long is the timeline, and how many clips are on it? Don't change anything.");
  expect.soft(facts.answer, "the timeline is one clip of 6 seconds").toMatch(/\b6(\.0+)?\b|\bsix\b/i);
  expect.soft((await readState(page)).historyLength, "a question must not edit").toBe(start.historyLength);

  // An edit lands on the clip that is there.
  await log("Split the clip on the Main track at 2 seconds and delete the first part.");
  const cut = clipsOf(await readState(page), "Main");
  expect.soft(cut.map((c) => Math.round(c.inPoint * 10) / 10), "only the part from 2 s on is left").toEqual([2]);

  // A title, then a follow-up that only makes sense with the talk so far.
  await log('Add a yellow title that says "Spotless" from 2 to 4 seconds.');
  const added = await title();
  expect.soft(added).toMatchObject({ start: 2, duration: 2 });
  await log("Make that title red and start it one second later.");
  const moved = await title();
  expect.soft(moved?.start).toBeCloseTo(3, 1);
  expect.soft(moved?.color).not.toBe(added?.color);
  await page.screenshot({ path: testInfo.outputPath("live-model.png") });

  // Each request that changed something is one undo step, and undoing them all gives the first project back.
  const edits = (await readState(page)).historyLength - start.historyLength;
  expect.soft(edits).toBe(3);
  for (let i = 0; i < edits; i++) await page.evaluate(() => (window as any).__openreelE2E.project.getState().undo());
  await expect.poll(async () => (await readState(page)).tracks.filter((t) => t.clips.length)).toEqual(start.tracks.filter((t) => t.clips.length));
  expect(turns.filter((t) => t.error)).toEqual([]);
});

test("a real model makes a vertical cut from one sentence, and undo removes it", async ({ page }, testInfo) => {
  const { turns, log } = await connect(page, testInfo);
  const start = await readState(page), before = await cutOf(page);
  await log('Make a 5 second vertical video from this footage with the title "Spotless windows".');
  const cut = await cutOf(page);
  expect.soft(cut.portrait, "the open sequence is upright").toBe(true);
  expect.soft(cut.duration).toBeGreaterThan(3);
  expect.soft(cut.duration).toBeLessThanOrEqual(6.5);
  expect.soft(cut.shots).toBeGreaterThan(0);
  expect.soft(cut.texts.map((t) => t.text.toLowerCase()).join(" ")).toContain("spotless");
  await page.screenshot({ path: testInfo.outputPath("live-model.png") });
  expect.soft((await readState(page)).historyLength - start.historyLength, "one request, one undo step").toBe(1);
  await page.evaluate(() => (window as any).__openreelE2E.project.getState().undo());
  await expect.poll(() => cutOf(page)).toEqual(before);
  expect(turns.filter((t) => t.error)).toEqual([]);
});

test("a real model makes a short ad and then changes it on request", async ({ page }, testInfo) => {
  const { turns, log } = await connect(page, testInfo);
  await log('Make a 5 second vertical ad from this footage. Open with "Spotless windows" and end with "Get a free quote".');
  const first = await cutOf(page);
  const cta = (cut: typeof first) => cut.texts.find((t) => /free quote/i.test(t.text));
  expect.soft(first.portrait).toBe(true);
  expect.soft(first.bars, "the footage fills the frame").toBe(0);
  expect.soft(first.duration).toBeGreaterThan(3);
  expect.soft(first.duration).toBeLessThanOrEqual(6.5);
  expect.soft(first.texts.some((t) => /spotless windows/i.test(t.text) && t.start < 1)).toBe(true);
  expect.soft(cta(first)?.start).toBeGreaterThan(1);
  await page.screenshot({ path: testInfo.outputPath("live-model.png") });
  await log("Start the free quote text half a second earlier.");
  const second = await cutOf(page);
  expect.soft(cta(second)?.start).toBeCloseTo((cta(first)?.start ?? 0) - 0.5, 1);
  expect.soft(second.shots, "a small change leaves the cut alone").toBe(first.shots);
  expect(turns.filter((t) => t.error)).toEqual([]);
});

test("a real model turns raw footage into a 30-second ad and refines it twice", async ({ page }, testInfo) => {
  const { turns, log } = await connect(page, testInfo, async () => { makeAdFootage(); await newProject(page); await openWithFootage(page, Object.values(FILES)); });
  const start = await sequenceState(page), history = (await readState(page)).historyLength;
  type Cut = Awaited<ReturnType<typeof sequenceState>>["active"];
  const cta = (cut: Cut) => cut.titles.filter((t: { text: string }) => /quote/i.test(t.text)).at(-1);
  const shotsOf = (cut: Cut) => cut.tracks.filter((t: { name: string }) => !/music|audio|dialogue/i.test(t.name)).flatMap((t: { clips: { start: number; duration: number }[] }) => t.clips);
  const pace = (cut: Cut) => shotsOf(cut).length / cut.duration;
  const describe = (name: string, cut: Cut) => console.log(`  [${name}] ${cut.width}x${cut.height}, ${cut.duration.toFixed(1)} s, ${shotsOf(cut).length} shots, ${cut.captions.length} captions (${cut.captions[0]?.animation}), titles: ${cut.titles.map((t: { text: string; start: number; end: number }) => `"${t.text}" ${t.start.toFixed(1)}-${t.end.toFixed(1)}`).join(", ")}`);

  await log("Make a 30-second vertical ad from this footage with a strong hook, fast cuts, animated captions, and a call to action to get a free quote.");
  const { active: ad } = await sequenceState(page);
  describe("ad", ad);
  await page.screenshot({ path: testInfo.outputPath("ad.png") });
  expect.soft([ad.width, ad.height]).toEqual([1080, 1920]);
  expect.soft(ad.duration).toBeGreaterThan(20);
  expect.soft(ad.duration).toBeLessThanOrEqual(34);
  expect.soft(shotsOf(ad).length, "fast cuts").toBeGreaterThan(6);
  expect.soft((await cutOf(page)).bars, "the footage fills the frame").toBe(0);
  expect.soft(ad.captions.length).toBeGreaterThan(5);
  expect.soft(ad.captions.every((c: { animation?: string }) => c.animation && c.animation !== "none"), "captions are animated").toBe(true);
  // A hook is a title or a spoken line. Speech always has captions here.
  expect.soft([...ad.titles, ...ad.captions].some((t: { start: number }) => t.start < 1), "words in the first second").toBe(true);
  expect.soft(cta(ad)?.end, "ends on the call to action").toBeGreaterThan(ad.duration - 3);

  await log("Move the call to action two seconds earlier.");
  const { active: earlier } = await sequenceState(page);
  describe("call to action earlier", earlier);
  expect.soft(cta(earlier)?.start).toBeCloseTo((cta(ad)?.start ?? 0) - 2, 0);
  expect.soft(shotsOf(earlier).length, "a small change leaves the cut alone").toBe(shotsOf(ad).length);

  await log("Make the cuts less aggressive.");
  const { active: calmer } = await sequenceState(page);
  describe("calmer", calmer);
  await page.screenshot({ path: testInfo.outputPath("calmer.png") });
  expect.soft(pace(calmer), "fewer cuts per second").toBeLessThan(pace(earlier));
  expect.soft(cta(calmer), "the call to action survives").toBeTruthy();
  expect.soft(calmer.captions.length, "the captions survive").toBeGreaterThan(5);

  // Whatever the model did, undoing it all gives the untouched project and footage back.
  for (let i = (await readState(page)).historyLength; i > history; i--) await page.evaluate(() => (window as any).__openreelE2E.project.getState().undo());
  const undone = await sequenceState(page);
  expect(undone.active.tracks).toEqual(start.active.tracks);
  expect(undone.media).toEqual(start.media);
  expect(turns.filter((t) => t.error)).toEqual([]);
});
