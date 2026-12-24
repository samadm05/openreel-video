import { writeFileSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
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
  for (;;) {
    await expect.poll(async () => (await chat()).status, { timeout: TURN_MS - (Date.now() - began), intervals: [1000] }).not.toBe("running");
    if ((await chat()).status !== "awaiting_confirm") break;
    // The editor asks before it deletes something, whoever the model is.
    await page.getByRole("button", { name: "Approve", exact: true }).click();
  }
  const { status: _status, usage, ...turn } = await chat();
  await settle(page);
  return { asked: text, seconds: Math.round((Date.now() - began) / 1000), ...turn, usage: { inputTokens: usage.inputTokens - before.inputTokens, outputTokens: usage.outputTokens - before.outputTokens } };
}

/** Opens a project with one 6-second clip, connects the model and returns a function that asks and keeps a record. */
async function connect(page: Page, testInfo: TestInfo): Promise<{ turns: Turn[]; log: (text: string) => Promise<Turn> }> {
  test.skip(!baseUrl || !model, "set OPENREEL_E2E_LLM_URL and OPENREEL_E2E_LLM_MODEL to use a real model");
  test.setTimeout(TURN_MS * 6);
  await openEditor(page);
  await page.evaluate((connection) => (window as any).__openreelE2E.aiConnection.getState().configure(connection), { provider: "compatible", model, baseUrl, apiKey: apiKey ?? "" });
  await page.getByRole("button", { name: "AI Editor chat" }).first().click();
  const turns: Turn[] = [];
  return { turns, log: async (text) => {
    const turn = await ask(page, text);
    turns.push(turn);
    writeFileSync(testInfo.outputPath("live-model.json"), JSON.stringify(turns, null, 2));
    console.log(`\n> ${text}  (${turn.seconds} s, ${turn.usage.inputTokens} in, ${turn.usage.outputTokens} out)\n${turn.calls.map((c) => `  ${c.status}: ${c.name} ${JSON.stringify(c.args).slice(0, 260)} -> ${String(c.said).slice(0, 400)}`).join("\n")}\n  ${turn.error ? `ERROR ${turn.error}` : turn.answer.slice(0, 400)}`);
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
