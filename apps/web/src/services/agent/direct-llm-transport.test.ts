import { afterEach, describe, expect, it, vi } from "vitest";
import type { LLMTurnInput } from "@openreel/agent/llm";
import { makeDirectBYOKClient, validateAIEndpoint } from "./direct-llm-transport";
import { withoutFrameImages } from "./frame-images";

afterEach(() => { vi.unstubAllGlobals(); });
describe("direct BYOK adapters", () => {
  it.each(["http://example.com/v1", "https://user:pass@example.com/v1", "https://example.com/v1?key=x", "javascript:alert(1)"])("rejects unsafe endpoint %s", (url) => expect(() => validateAIEndpoint(url)).toThrow());
  it("supports localhost without authentication and custom model IDs", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "ready" }, finish_reason: "stop" }] }), { status: 200 })); vi.stubGlobal("fetch", fetch);
    const client = makeDirectBYOKClient({ provider: "compatible", baseUrl: "http://localhost:1234/v1/", model: "custom/model", apiKey: "" });
    expect((await client.complete({ messages: [], tools: [] })).text).toBe("ready");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, globalThis.RequestInit];
    expect(url).toBe("http://localhost:1234/v1/chat/completions"); expect(init.credentials).toBe("omit"); expect(init.redirect).toBe("error"); expect(JSON.parse(init.body as string).model).toBe("custom/model");
  });
  it("uses the Anthropic adapter and never exposes upstream credential echoes in errors", async () => {
    const fetch = vi.fn(async () => new Response("fixture-secret-echo", { status: 401 })); vi.stubGlobal("fetch", fetch);
    const client = makeDirectBYOKClient({ provider: "anthropic", baseUrl: "https://example.com/v1", model: "fixture-model", apiKey: "fixture-key" });
    await expect(client.complete({ messages: [], tools: [] })).rejects.toThrow(/HTTP 401/);
    await expect(client.complete({ messages: [], tools: [] })).rejects.not.toThrow(/fixture-secret/);
  });
  it.each([
    ["http://localhost:11434/v1", "request (30935 tokens) exceeds the available context size (4096 tokens), try increasing it", /about 30,935 tokens.*room for 4,096.*OLLAMA_CONTEXT_LENGTH/],
    ["http://localhost:1234/v1", "The number of tokens to keep is greater than the context length", /larger context length/],
    ["http://localhost:11434/v1", "registry.ollama.ai/library/some-model does not support tools", /cannot use tools/],
    ["https://example.com/v1", "bad key fixture-secret-echo", /HTTP 400/],
  ])("says what to change when %s answers 400: %s", async (baseUrl, message, expected) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message } }), { status: 400 })));
    const error = await makeDirectBYOKClient({ provider: "compatible", baseUrl, model: "fixture", apiKey: "" }).complete({ messages: [], tools: [] }).then(() => null, (e: Error) => e);
    expect(error?.message).toMatch(expected);
    expect(error?.message).not.toMatch(/try increasing it|registry|fixture-secret/);
  });
  it.each([
    ["llama.cpp", 500, "image input is not supported - hint: if this is unexpected, you may need to provide the mmproj"],
    ["OpenRouter", 404, "No endpoints found that support image input"],
  ])("goes on without pictures when %s refuses them, and remembers it", async (_server, status, message) => {
    const sent: { messages: { role: string; content: unknown }[] }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: globalThis.RequestInit) => {
      const body = JSON.parse(init.body as string); sent.push(body);
      return JSON.stringify(body).includes("image_url") ? new Response(JSON.stringify({ error: { message } }), { status }) : new Response(JSON.stringify({ choices: [{ message: { content: "done" }, finish_reason: "stop" }] }), { status: 200 });
    }));
    const onPicturesRefused = vi.fn();
    const client = makeDirectBYOKClient({ provider: "compatible", baseUrl: "http://localhost:1234/v1", model: "text-only", apiKey: "", onPicturesRefused });
    const messages: LLMTurnInput["messages"] = [{ role: "user", content: "Look" }, { role: "assistant", content: "", toolUses: [{ id: "a", name: "inspect_frames", input: {} }] }, { role: "tool", results: [{ toolUseId: "a", isError: false, content: [{ type: "text", text: "brightness 0.5" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }] }] }];
    expect((await client.complete({ messages, tools: [] })).text).toBe("done");
    expect(sent).toHaveLength(2);
    expect(onPicturesRefused).toHaveBeenCalledTimes(1);
    expect(sent[1].messages.at(-1)).toMatchObject({ role: "tool", content: expect.stringMatching(/^brightness 0\.5\n.*not included/) });
    // After the turn the chat keeps the same words, so the server has nothing to read again.
    await client.complete({ messages: withoutFrameImages(messages), tools: [] });
    expect(sent).toHaveLength(3);
    expect(sent[2]).toEqual(sent[1]);
  });
  it("explains browser network/CORS failure without proxying", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const client = makeDirectBYOKClient({ provider: "openai", baseUrl: "https://example.com/v1", model: "fixture", apiKey: "fixture" });
    await expect(client.complete({ messages: [], tools: [] })).rejects.toThrow(/CORS/);
  });
});
