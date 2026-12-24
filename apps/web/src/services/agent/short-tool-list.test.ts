import { describe, expect, it, vi } from "vitest";
import type { LLMResponse, LLMToolUse, LLMTurnInput } from "@openreel/agent/llm";
import { editingToolDefs, editingToolReadOnly } from "./editing-tools";
import { COMMON_TOOLS, withShortToolList } from "./short-tool-list";

const tools = editingToolDefs("openai") as { function: { name: string; description: string } }[];
const names = tools.map((tool) => tool.function.name);
const reply = (...toolUses: LLMToolUse[]): LLMResponse => ({ text: "", toolUses, stopReason: "tool_use" });

const setup = (...uses: LLMToolUse[]) => {
  const complete = vi.fn(async (_input: LLMTurnInput) => reply(...uses));
  const execute = vi.fn(async () => ({ ok: true as const, summary: "done" }));
  return { complete, execute, short: withShortToolList({ llm: { complete }, tools, execute, readOnly: editingToolReadOnly }) };
};
const ask = async (input: Record<string, unknown>) => (await setup({ id: "1", name: "run_tool", input }).short.llm.complete({ messages: [], tools: [] })).toolUses[0];

describe("the short tool list for models on this computer", () => {
  it("is less than half as long and still names every tool", () => {
    const { short } = setup();
    expect(COMMON_TOOLS.filter((name) => !names.includes(name))).toEqual([]);
    const text = JSON.stringify(short.tools);
    expect(text.length).toBeLessThan(JSON.stringify(tools).length / 2);
    expect(names.filter((name) => !text.includes(name))).toEqual([]);
  });

  it("returns the full definition of a tool and says which names do not exist", async () => {
    const { short, execute } = setup();
    const found = await short.execute("describe_tools", { names: ["add_transition", "add_sparkle"] }, null);
    expect(found).toMatchObject({ ok: true, summary: "Looked up add transition", data: { tools: [tools.find((tool) => tool.function.name === "add_transition")!.function], unknown: ["add_sparkle"] } });
    expect(await short.execute("describe_tools", { names: ["add_sparkle"] }, null)).toMatchObject({ ok: false, error: { message: expect.stringContaining("add_transition") } });
    expect(short.readOnly("describe_tools")).toBe(true);
    expect(short.readOnly("add_transition")).toBe(false);
    expect(execute).not.toHaveBeenCalled();
  });

  it("turns run_tool into the real call, however the model wrote the input", async () => {
    const real = { id: "1", name: "add_track", input: { trackType: "video" } };
    expect(await ask({ name: "add_track", input: { trackType: "video" } })).toEqual(real);
    expect(await ask({ name: "add_track", input: '{"trackType":"video"}' })).toEqual(real);
    expect(await ask({ name: "add_track", trackType: "video" })).toEqual(real);
    expect((await ask({ name: "add_track", input: "not json" })).name).toBe("run_tool");
    const { short, execute } = setup();
    expect(await short.execute("run_tool", { input: {} }, null)).toMatchObject({ ok: false, error: { message: expect.stringContaining("needs the tool's name") } });
    await short.execute("add_track", real.input, null);
    expect(execute).toHaveBeenCalledWith("add_track", real.input, null);
  });

  it("shows the model its past calls the way it wrote them", async () => {
    const { short, complete } = setup();
    const messages: LLMTurnInput["messages"] = [{ role: "assistant", content: "", toolUses: [{ id: "a", name: "add_track", input: { trackType: "video" } }, { id: "b", name: "list_clips", input: {} }] }];
    await short.llm.complete({ system: "Edit.", messages, tools: [] });
    expect(complete.mock.calls[0][0].system).toMatch(/^Edit\. .*describe_tools.*run_tool/);
    expect(complete.mock.calls[0][0].messages).toEqual([{ role: "assistant", content: "", toolUses: [{ id: "a", name: "run_tool", input: { name: "add_track", input: { trackType: "video" } } }, { id: "b", name: "list_clips", input: {} }] }]);
  });
});
