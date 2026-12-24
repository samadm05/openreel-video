import type { EditSchema } from "@openreel/core/editing/safe-json";

export type ModelSchema = Omit<EditSchema, "properties" | "items" | "additionalProperties"> & {
  description?: string;
  properties?: Record<string, ModelSchema>;
  items?: ModelSchema;
  additionalProperties?: boolean | ModelSchema;
};

/** Bounds this wide only guard the engine; they tell a model nothing. */
const GUARD_BOUND = 86_400;

/**
 * What a model is shown of a tool's input. Every call is still checked against the full schema before anything
 * changes, so this leaves out what only guards the engine: patterns, length limits and very wide number ranges.
 * They cost input on every request, and servers that turn a schema into a grammar (Ollama, llama.cpp, LM Studio)
 * refuse long repetitions such as "at most 2000 items" outright.
 *
 * `instead` replaces a part that is better explained in words, keyed by the schema object itself.
 */
export function modelSchema(schema: EditSchema, instead: ReadonlyMap<EditSchema, ModelSchema> = new Map()): ModelSchema {
  const replacement = instead.get(schema);
  if (replacement) return replacement;
  const { pattern: _pattern, maxLength: _maxLength, maxItems: _maxItems, minimum, maximum, properties, items, additionalProperties, ...rest } = schema;
  return {
    ...rest,
    ...(schema.enum && !schema.type && schema.enum.every((value) => typeof value === "string") ? { type: "string" as const } : {}),
    ...(minimum !== undefined && minimum > -GUARD_BOUND ? { minimum } : {}),
    ...(maximum !== undefined && maximum < GUARD_BOUND ? { maximum } : {}),
    ...(properties ? { properties: Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, modelSchema(value, instead)])) } : {}),
    ...(items ? { items: modelSchema(items, instead) } : {}),
    ...(additionalProperties === undefined ? {} : { additionalProperties: typeof additionalProperties === "object" ? modelSchema(additionalProperties, instead) : additionalProperties }),
  };
}
