import { makeClientFromSend, withRetry, LLMHttpError, parseRetryAfterMs, type LLMClient } from "@openreel/agent/llm";
import { hasFrameImages, withoutFrameImages } from "./frame-images";
import { contextTooSmallHint, isOllamaEndpoint, OLLAMA_ORIGINS_HINT } from "../ai-models";
import type { AIProvider } from "../../stores/ai-connection-store";

interface DirectConnection { provider: AIProvider; baseUrl: string; model: string; apiKey: string; signal?: AbortSignal; onPicturesRefused?: () => void }
export function validateAIEndpoint(baseUrl: string): string {
  const url = new URL(baseUrl.trim());
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || (url.protocol !== "https:" && !(local && url.protocol === "http:"))) throw new Error("Use an HTTPS base URL, or HTTP on localhost, without credentials, query parameters or fragments.");
  url.pathname = url.pathname.replace(/\/(?:chat\/completions|messages)\/?$/, "");
  return url.href.replace(/\/+$/, "");
}
/** Recognizes the two refusals a user can act on. Only numbers are taken from the reply; its text is never shown. */
function explainBadRequest(reply: string, ollama: boolean): string | null {
  if (/does not support tools/i.test(reply)) return "This model cannot use tools, so it cannot edit. Choose a model that supports tool calling.";
  const sizes = /\((\d+) tokens\) exceeds the available context size \((\d+) tokens\)/i.exec(reply);
  if (sizes) return contextTooSmallHint(ollama, Number(sizes[1]), Number(sizes[2]));
  return /context[ _](?:size|length|window)|prompt is too long/i.test(reply) ? contextTooSmallHint(ollama) : null;
}
/** Servers word this differently: llama.cpp answers 500, Ollama 400, OpenRouter 404. */
const refusesPictures = (reply: string): boolean => /image|vision|multimodal/i.test(reply) && /not support|unsupported|no endpoints|mmproj|missing data|cannot (?:process|read)/i.test(reply);

class PicturesRefusedError extends Error {}

export function makeDirectBYOKClient(options: DirectConnection): LLMClient {
  const baseUrl = validateAIEndpoint(options.baseUrl);
  if (!options.model.trim()) throw new Error("Enter a model ID that supports tools.");
  if (options.apiKey && /[\r\n]/.test(options.apiKey)) throw new Error("Invalid API key.");
  const provider = options.provider === "anthropic" ? "anthropic" : "openai";
  const send = withRetry(async (body: unknown) => {
    options.signal?.throwIfAborted();
    let res: Response;
    try {
      res = await fetch(`${baseUrl}${provider === "anthropic" ? "/messages" : "/chat/completions"}`, { method: "POST", redirect: "error", credentials: "omit", headers: { "Content-Type": "application/json", ...(provider === "anthropic" ? { "x-api-key": options.apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" } : options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}) }, body: JSON.stringify(body), signal: options.signal });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (isOllamaEndpoint(baseUrl)) throw new Error(OLLAMA_ORIGINS_HINT);
      throw new Error("The model endpoint could not be reached. Check its URL and browser CORS support. No proxy or security bypass is used.");
    }
    // Never include upstream response bodies: providers can echo credentials.
    const reply = res.ok ? "" : (await res.text().catch(() => "")).slice(0, 4000);
    if (!res.ok && refusesPictures(reply)) throw new PicturesRefusedError(`The model cannot see pictures (HTTP ${res.status}).`);
    const explained = res.status === 400 ? explainBadRequest(reply, isOllamaEndpoint(baseUrl)) : null;
    if (explained) throw new Error(explained);
    if (!res.ok) throw new LLMHttpError(`Model endpoint returned HTTP ${res.status}. Check the key, model ID and provider settings.`, res.status, parseRetryAfterMs(res.headers.get("retry-after")));
    let raw: unknown;
    try { raw = await res.json(); } catch { throw new Error("The endpoint returned invalid JSON. Check the API adapter and endpoint."); }
    if (!raw || typeof raw !== "object" || (provider === "openai" && !("choices" in raw)) || (provider === "anthropic" && !("content" in raw))) throw new Error("The endpoint returned an unsupported response. Choose the correct API adapter and a tool-capable model.");
    return raw;
  }, { signal: options.signal, retries: 2 });
  const client = makeClientFromSend({ provider, model: options.model.trim(), maxTokens: provider === "anthropic" ? 16_000 : 8192, send });
  let blind = false;
  return {
    complete: async (input) => {
      const plain = () => client.complete({ ...input, messages: withoutFrameImages(input.messages) });
      if (blind) return plain();
      try { return await client.complete(input); } catch (error) {
        if (!(error instanceof PicturesRefusedError) || !hasFrameImages(input.messages)) throw error;
        blind = true;
        options.onPicturesRefused?.();
        return plain();
      }
    },
  };
}
