import type { LoopMessage } from "@openreel/agent/llm";

const LEFT_OUT = "[The picture is not included. Rely on the numbers and names here, and describe only what you really saw.]";

export const hasFrameImages = (messages: readonly LoopMessage[]): boolean => messages.some((message) => message.role === "tool" && message.results.some((result) => typeof result.content !== "string"));

/**
 * Tool history keeps the measurements and IDs, and says that a picture was left out. Used after a turn, so old
 * footage is not sent again or to another provider, and for a model that cannot see. Both give the same text:
 * a server that keeps what it has read does not have to read the conversation again.
 */
export function withoutFrameImages(messages: readonly LoopMessage[]): LoopMessage[] {
  return messages.map((message) => message.role !== "tool" ? message : {
    ...message, results: message.results.map((result) => typeof result.content === "string" ? result : {
      ...result, content: [...result.content.flatMap((block) => block.type === "text" ? [block.text] : []), LEFT_OUT].join("\n"),
    }),
  });
}
