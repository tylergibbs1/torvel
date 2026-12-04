import { closest, OBJECT_KIND_LABELS, type ObjectKind } from "@torvel/contracts";
import type { z } from "zod";

export { closest };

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
