/**
 * A command's input as one short line, e.g.
 * `{jobId: string, responseFormat?: "concise"|"detailed"}`, so an agent can
 * pick and call a command from a search result without its full JSON Schema.
 * Nested objects read as `object`; the command's examples show their shape.
 */

type Schema = { readonly [key: string]: unknown };

const MAX_ENUM = 4;

const asSchema = (v: unknown): Schema =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Schema) : {};

function typeOf(node: Schema): string {
  if ("const" in node) return JSON.stringify(node.const);
  if (Array.isArray(node.enum)) {
    const shown = node.enum.slice(0, MAX_ENUM).map((v) => JSON.stringify(v));
    return [...shown, ...(node.enum.length > MAX_ENUM ? ["…"] : [])].join("|");
  }
  const union = (Array.isArray(node.anyOf) ? node.anyOf : node.oneOf) as unknown[] | undefined;
  if (Array.isArray(union)) {
    const parts = [...new Set(union.map((u) => typeOf(asSchema(u))))];
    return parts.length <= 3 ? parts.join("|") : "object";
  }
  if (node.type === "array") {
    const item = typeOf(asSchema(node.items));
    return item.includes("|") ? `(${item})[]` : `${item}[]`;
  }
  if (Array.isArray(node.type)) return node.type.join("|");
  if (typeof node.type === "string") return node.type;
  return "object";
}

export function signature(inputSchema: Schema): string {
  const properties = asSchema(inputSchema.properties);
  const required = new Set(Array.isArray(inputSchema.required) ? inputSchema.required : []);
  const fields = Object.entries(properties).map(
    ([name, s]) => `${name}${required.has(name) ? "" : "?"}: ${typeOf(asSchema(s))}`,
  );
  return `{${fields.join(", ")}}`;
}
