import type { ToolResult } from "@openreel/agent";
import type { LLMClient, LLMToolUse, LoopMessage } from "@openreel/agent/llm";

/** Offered in full to a model on this computer. The others are one lookup away. */
export const COMMON_TOOLS: readonly string[] = [
  "get_editor_state", "list_media", "list_tracks", "list_clips", "list_text_clips", "list_sequences", "open_sequence", "review_timeline", "inspect_preview",
  "transcribe_media", "describe_footage", "search_footage", "find_highlights", "get_caption_transcript",
  "create_first_cut", "create_shorts", "build_sequence", "create_sequence", "reframe_clips", "update_project_settings",
  "add_clip", "move_clip", "trim_clip", "split_clip", "remove_clip", "set_clip_speed", "set_clip_volume", "set_clip_fade", "set_clip_transform",
  "create_text_clip", "update_text_clip", "remove_text_clip", "add_captions", "set_caption_style",
  "soften_cuts", "remove_silence", "remove_filler_words", "transcript_cut_range", "remember_preference", "open_export",
];

export const DESCRIBE_TOOLS = "describe_tools";
export const RUN_TOOL = "run_tool";

/** The shared instructions name tools that are not in the short list. */
export const SHORT_LIST_NOTE = `A tool that is named here but is not in your tool list also works: look it up with ${DESCRIBE_TOOLS}, then call it with ${RUN_TOOL}. Use the tools in your list when they can do the job.`;

type ToolDef = { type: string; function: { name: string; description: string; parameters: unknown } };
type Execute<Host> = (name: string, args: Record<string, unknown>, host: Host) => Promise<ToolResult>;

const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[]): ToolDef =>
  ({ type: "function", function: { name, description, parameters: { type: "object", required, properties, additionalProperties: false } } });

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** `run_tool` becomes the call it stands for, so checks, approval, undo and the chat all see the real tool. */
function unwrap(use: LLMToolUse): LLMToolUse {
  if (use.name !== RUN_TOOL || typeof use.input.name !== "string") return use;
  const { name, input, ...rest } = use.input;
  // Small models send the input as text, or put its fields next to the name.
  let args: unknown = input ?? rest;
  if (typeof args === "string") try { args = JSON.parse(args); } catch { return use; }
  return isObject(args) ? { ...use, name: name as string, input: args } : use;
}

/**
 * Sends a short tool list to a model that runs on the user's own computer, where every token of the full list
 * costs reading time, memory and writing speed. Nothing is taken away: the remaining tools are listed by name,
 * `describe_tools` returns their full definitions and `run_tool` runs them.
 */
export function withShortToolList<Host>(full: { llm: LLMClient; tools: unknown[]; execute: Execute<Host>; readOnly: (name: string) => boolean }): typeof full {
  const defs = new Map((full.tools as ToolDef[]).map((def) => [def.function.name, def]));
  const common = COMMON_TOOLS.flatMap((name) => defs.get(name) ?? []);
  const others = [...defs.keys()].filter((name) => !COMMON_TOOLS.includes(name));
  const tools = [
    ...common,
    tool(DESCRIBE_TOOLS, `Look up the inputs of more tools before using them with ${RUN_TOOL}: ${others.join(", ")}.`, { names: { type: "array", items: { type: "string" } } }, ["names"]),
    tool(RUN_TOOL, `Run a tool that you looked up with ${DESCRIBE_TOOLS}.`, { name: { type: "string" }, input: { type: "object" } }, ["name", "input"]),
  ];
  const listed = new Set(tools.map((def) => def.function.name));
  // The model must read its own past calls the way it wrote them; a changed history also has to be read again from the start.
  const wrap = (use: LLMToolUse): LLMToolUse => listed.has(use.name) || !defs.has(use.name) ? use : { ...use, name: RUN_TOOL, input: { name: use.name, input: use.input } };
  const history = (messages: LoopMessage[]): LoopMessage[] => messages.map((message) => message.role === "assistant" ? { ...message, toolUses: message.toolUses.map(wrap) } : message);

  const describe = ({ names }: Record<string, unknown>): ToolResult => {
    const wanted = Array.isArray(names) ? names.map(String) : typeof names === "string" ? [names] : [];
    const found = wanted.flatMap((name) => defs.get(name)?.function ?? []);
    const unknown = wanted.filter((name) => !defs.has(name));
    return found.length
      ? { ok: true, summary: `Looked up ${found.map((def) => def.name.replaceAll("_", " ")).join(", ")}`, data: { tools: found, ...(unknown.length ? { unknown } : {}) } }
      : { ok: false, summary: "No such tool", error: { code: "INVALID_EDIT", message: `Give names from this list: ${others.join(", ")}.` } };
  };
  return {
    tools,
    llm: {
      complete: async (input) => {
        const response = await full.llm.complete({ ...input, system: `${input.system ?? ""} ${SHORT_LIST_NOTE}`.trim(), messages: history(input.messages) });
        return { ...response, toolUses: response.toolUses.map(unwrap) };
      },
    },
    readOnly: (name) => name === DESCRIBE_TOOLS || full.readOnly(name),
    execute: async (name, args, host) => {
      if (name === DESCRIBE_TOOLS) return describe(args);
      if (name === RUN_TOOL) return { ok: false, summary: "Edit rejected", error: { code: "INVALID_EDIT", message: `${RUN_TOOL} needs the tool's name and its input as an object.` } };
      return full.execute(name, args, host);
    },
  };
}
