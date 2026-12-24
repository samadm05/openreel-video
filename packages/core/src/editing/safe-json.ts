/** Small, deliberately closed JSON-schema subset shared by edit files and tools. */
export interface EditSchema {
  type?: "object" | "array" | "string" | "number" | "boolean";
  properties?: Record<string, EditSchema>;
  required?: string[];
  additionalProperties?: boolean | EditSchema;
  items?: EditSchema;
  enum?: readonly unknown[];
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  maxItems?: number;
  pattern?: string;
}

type Report = (problem: string) => void;
const listed = (values: readonly unknown[]): string => values.slice(0, 40).join(", ") + (values.length > 40 ? ", …" : "");

/** Rejects a value that does not fit the schema, with the first problem found. */
export function validateEditJSON(value: unknown, schema: EditSchema, path = "$", depth = 0): void {
  check(value, schema, path, depth, (problem) => { throw new Error(problem); });
}

/** Everything that does not fit the schema, so that a caller can correct it in one go. Empty when the value is valid. */
export function editJSONProblems(value: unknown, schema: EditSchema, limit = 8): string[] {
  const problems: string[] = [];
  check(value, schema, "$", 0, (problem) => { if (problems.length < limit) problems.push(problem); });
  return problems;
}

function check(value: unknown, schema: EditSchema, path: string, depth: number, report: Report): void {
  if (depth > 32) return report(`${path}: document is too deeply nested`);
  if (schema.enum && !schema.enum.includes(value)) return report(`${path}: unsupported value, use one of ${listed(schema.enum)}`);
  if (schema.type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) return report(`${path}: expected a finite number`);
    const { minimum = -Infinity, maximum = Infinity } = schema;
    if (value < minimum || value > maximum) return report(`${path}: number is outside the supported range (${minimum} to ${maximum})`);
  } else if (schema.type === "string") {
    const longest = schema.maxLength ?? 10000;
    if (typeof value !== "string" || value.length > longest) return report(`${path}: invalid string (text of at most ${longest} characters)`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) return report(`${path}: unsupported string value`);
  } else if (schema.type === "boolean") {
    if (typeof value !== "boolean") return report(`${path}: expected a boolean`);
  } else if (schema.type === "array") {
    const most = schema.maxItems ?? 2000;
    if (!Array.isArray(value) || value.length > most) return report(`${path}: invalid or oversized array (a list of at most ${most})`);
    value.forEach((item, i) => check(item, schema.items ?? {}, `${path}[${i}]`, depth + 1, report));
  } else if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) return report(`${path}: expected an object`);
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (!(key in obj)) report(`${path}.${key}: required`);
    for (const [key, item] of Object.entries(obj)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) { report(`${path}: forbidden property`); continue; }
      const child = schema.properties?.[key];
      if (child) check(item, child, `${path}.${key}`, depth + 1, report);
      else if (typeof schema.additionalProperties === "object") check(item, schema.additionalProperties, `${path}.${key}`, depth + 1, report);
      else if (schema.additionalProperties !== true) report(`${path}.${key}: unsupported property${schema.properties ? ` (accepted here: ${listed(Object.keys(schema.properties)) || "none"})` : ""}`);
    }
  }
}

export const editString: EditSchema = { type: "string", maxLength: 10000 };
export const editId: EditSchema = { type: "string", pattern: "^[a-zA-Z0-9_.:-]{1,200}$" };
export const editNumber = (minimum = -100000, maximum = 100000): EditSchema => ({ type: "number", minimum, maximum });
export const editTime = editNumber(0, 86400);
export const editBoolean: EditSchema = { type: "boolean" };
export const editEnum = (values: readonly string[]): EditSchema => ({ type: "string", enum: values });
export const editObject = (properties: Record<string, EditSchema>, required: string[] = []): EditSchema => ({ type: "object", properties, required, additionalProperties: false });
export const editArray = (items: EditSchema, maxItems = 2000): EditSchema => ({ type: "array", items, maxItems });
