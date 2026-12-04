import { OBJECT_KIND_LABELS, type ObjectKind } from "@torvel/contracts";
import type { z } from "zod";

/** Case and separators (`_`, `-`, `.`, space) do not distinguish names. */
const normalize = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[-_.\s]+/g, ".");

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0] ?? 0;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j] ?? 0;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(above + 1, (row[j - 1] ?? 0) + 1, diagonal + cost);
      diagonal = above;
    }
  }
  return row[b.length] ?? 0;
}

/**
 * The candidate nearest to `input` by edit distance, ignoring case and
 * separators, or null when none is close enough to be the intended name.
 */
export function closest(input: string, candidates: readonly string[]): string | null {
  const wanted = normalize(input);
  let best: string | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const d = distance(wanted, normalize(candidate));
    if (d < bestDistance) {
      best = candidate;
      bestDistance = d;
    }
  }
  return bestDistance <= Math.max(2, Math.floor(wanted.length / 3)) ? best : null;
}

/** ` Closest: x.` or nothing. */
export const closestHint = (input: string, candidates: readonly string[]): string => {
  const c = closest(input, candidates);
  return c === null ? "" : ` Closest: ${c}.`;
};

/**
 * The message for an unknown command id. An id with parameters packed into
 * it (`model.inspect {}`, `model.inspect(kind)`) is called out, since the
 * fix is to move them into the input, not to pick another command.
 */
export function unknownCommandMessage(name: string, commands: readonly string[]): string {
  const packed = /^([\w.-]+)\s*[({[]/.exec(name);
  const bare = packed?.[1] ?? name;
  const hint = closestHint(bare, commands);
  const params = packed
    ? " Command ids have no parameters; pass them as the input (params) instead."
    : "";
  return `Unknown command "${name}".${hint}${params}`;
}

const KIND_NAMES: readonly string[] = (
  Object.entries(OBJECT_KIND_LABELS) as [
    ObjectKind,
    { label: string; aliases: readonly string[] },
  ][]
).flatMap(([kind, l]) => [l.label, kind, ...l.aliases]);

/** The message for an object kind that no kind, label or alias matches. */
export function unknownKindMessage(kind: string): string {
  return `Unknown object kind "${kind}".${closestHint(kind, KIND_NAMES)}`;
}

/**
 * zod error customisation that names the nearest known field for an
 * unrecognised key, e.g. `Unrecognized key "objectID". Closest: objectId.`
 * Pass it as `{ error: suggestingErrors }` to `safeParse`.
 */
export const suggestingErrors: z.core.$ZodErrorMap = (issue) => {
  if (issue.code !== "unrecognized_keys") return undefined;
  const shape = (issue.inst?._zod.def as { shape?: Record<string, unknown> } | undefined)?.shape;
  const known = Object.keys(shape ?? {});
  return issue.keys.map((key) => `Unrecognized key "${key}".${closestHint(key, known)}`).join(" ");
};
