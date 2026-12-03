/**
 * Canonical JSON: object keys sorted, `undefined` properties omitted, and
 * non-finite numbers rejected. Equal values always serialize to equal text.
 */
export function canonicalJson(value: unknown, indent?: number): string {
  return JSON.stringify(normalize(value, "$"), null, indent);
}

function normalize(value: unknown, at: string): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`canonicalJson: non-finite number at ${at}`);
    return value;
  }
  if (Array.isArray(value)) return value.map((v, i) => normalize(v, `${at}[${i}]`));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = normalize(v, `${at}.${key}`);
    }
    return out;
  }
  throw new TypeError(`canonicalJson: unsupported ${typeof value} at ${at}`);
}
