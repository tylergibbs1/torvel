/** One token of a JSON line, typed for colouring. */
export interface Token {
  readonly kind: "key" | "string" | "number" | "punct";
  readonly text: string;
}

const WIDTH = 56;

function scalar(value: unknown): Token {
  if (typeof value === "string") return { kind: "string", text: JSON.stringify(value) };
  return { kind: "number", text: JSON.stringify(value) };
}

const width = (tokens: readonly Token[]) => tokens.reduce((n, t) => n + t.text.length, 0);

/** The value as tokens on one line, keys unquoted. */
function flat(value: unknown): Token[] {
  if (value === null || typeof value !== "object") return [scalar(value)];
  const out: Token[] = [];
  if (Array.isArray(value)) {
    out.push({ kind: "punct", text: "[" });
    value.forEach((v, i) => {
      out.push(...flat(v));
      if (i < value.length - 1) out.push({ kind: "punct", text: ", " });
    });
    out.push({ kind: "punct", text: "]" });
    return out;
  }
  const entries = Object.entries(value);
  out.push({ kind: "punct", text: "{ " });
  entries.forEach(([k, v], i) => {
    out.push({ kind: "key", text: k }, { kind: "punct", text: ": " }, ...flat(v));
    if (i < entries.length - 1) out.push({ kind: "punct", text: ", " });
  });
  out.push({ kind: "punct", text: " }" });
  return out;
}

/** The value on one line, or null when it is wider than `room` characters. */
function inline(value: unknown, room: number): Token[] | null {
  const tokens = flat(value);
  return width(tokens) <= room ? tokens : null;
}

/**
 * Pretty-prints a command input the way an agent client shows a tool call: keys unquoted,
 * short objects and arrays kept on one line, two-space indents.
 */
export function jsonLines(value: unknown): Token[][] {
  const lines: Token[][] = [];
  const walk = (v: unknown, indent: number, prefix: Token[], suffix: string) => {
    const pad: Token = { kind: "punct", text: " ".repeat(indent) };
    const one = inline(v, WIDTH - indent - width(prefix) - suffix.length);
    if (one) {
      lines.push([pad, ...prefix, ...one, { kind: "punct", text: suffix }]);
      return;
    }
    const isArray = Array.isArray(v);
    lines.push([pad, ...prefix, { kind: "punct", text: isArray ? "[" : "{" }]);
    const entries: [string | null, unknown][] = isArray
      ? (v as unknown[]).map((x) => [null, x])
      : Object.entries(v as object);
    entries.forEach(([k, x], i) => {
      const comma = i < entries.length - 1 ? "," : "";
      const p: Token[] =
        k === null
          ? []
          : [
              { kind: "key", text: k },
              { kind: "punct", text: ": " },
            ];
      walk(x, indent + 2, p, comma);
    });
    lines.push([pad, { kind: "punct", text: (isArray ? "]" : "}") + suffix }]);
  };
  walk(value, 0, [], "");
  return lines;
}
