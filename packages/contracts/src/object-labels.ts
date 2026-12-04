import type { ObjectKindLabel } from "./objects/common.ts";
import type { ObjectKind } from "./objects/index.ts";
import { OBJECT_KIND_LABELS } from "./objects/index.ts";

export type { LabelBasis, ObjectKindLabel } from "./objects/common.ts";
export { OBJECT_KIND_LABELS } from "./objects/index.ts";

const ALIAS_TO_KIND: ReadonlyMap<string, ObjectKind> = new Map(
  (Object.entries(OBJECT_KIND_LABELS) as [ObjectKind, ObjectKindLabel][]).flatMap(([kind, l]) =>
    [kind, l.label, ...l.aliases].map((a) => [a.toLowerCase(), kind] as const),
  ),
);

/**
 * Labels whose basis is missing or empty. The type already requires a basis; this
 * catches values that reach the table without type checking (JSON, casts).
 */
export function unjustifiedLabels(
  labels: Readonly<Record<string, { readonly label: string; readonly basis?: unknown }>>,
): string[] {
  return Object.values(labels)
    .filter(({ basis }) => {
      const b = basis as Partial<{ kind: string; source: string; reason: string }> | undefined;
      if (b?.kind === "precedent") return !b.source?.trim();
      if (b?.kind === "maintainer") return !b.reason?.trim();
      return true;
    })
    .map((l) => l.label);
}

/** Resolves a kind, display label or alias (case-insensitive) to a kind, or null. */
export function resolveObjectKind(name: string): ObjectKind | null {
  return ALIAS_TO_KIND.get(name.trim().toLowerCase()) ?? null;
}
