/**
 * The core listing is sent to every default agent on every request, so its
 * size must not grow with the registries behind it. Registry name lists
 * (marked `x-registry` in the contracts) and many-variant unions (edit ops)
 * are replaced by a stub that says where the full schema is; the server
 * still validates against the full schema, and its errors name the valid
 * options.
 */

/** Unions with more variants than this (edit ops) are not sent inline. */
const MOST_VARIANTS = 6;

type Node = Record<string, unknown>;

const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && !Array.isArray(v);

/** The const-valued property every variant has (`op`, `kind`), if there is one. */
function discriminator(variants: readonly unknown[]): string | null {
  const [first] = variants;
  if (!isNode(first) || !isNode(first.properties)) return null;
  for (const key of Object.keys(first.properties)) {
    const tagged = variants.every(
      (v) =>
        isNode(v) &&
        isNode(v.properties) &&
        isNode(v.properties[key]) &&
        "const" in v.properties[key],
    );
    if (tagged) return key;
  }
  return null;
}

export function coreInputSchema(schema: Node, command: string): Node {
  const where = `catalog_list {"name":"${command}"}`;
  const said = (n: Node) => (typeof n.description === "string" ? `${n.description} ` : "");
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!isNode(node)) return node;
    if (node["x-registry"] === true) {
      const { enum: _names, "x-registry": _tag, ...rest } = node;
      return { ...rest, description: `${said(node)}Valid names: ${where}.` };
    }
    for (const union of ["oneOf", "anyOf"] as const) {
      const variants = node[union];
      if (!Array.isArray(variants) || variants.length <= MOST_VARIANTS) continue;
      const key = discriminator(variants);
      return {
        type: "object",
        ...(key === null ? {} : { required: [key], properties: { [key]: { type: "string" } } }),
        description: `${said(node)}Each shape and its fields: ${where}.`,
      };
    }
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)]));
  };
  return walk(schema) as Node;
}
