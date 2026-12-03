import type { ObjectKind } from "./model.ts";

export interface ObjectKindLabel {
  /** Display label familiar to AnyLogic users. */
  readonly label: string;
  /** Names accepted (case-insensitive) as aliases of the kind in commands and search. */
  readonly aliases: readonly string[];
}

/**
 * Display vocabulary per object kind. Contract `kind` values stay neutral;
 * UIs and command docs show `label` and accept `aliases`.
 */
export const OBJECT_KIND_LABELS = {
  source: { label: "Source", aliases: ["source"] },
  sink: { label: "Sink", aliases: ["sink", "exit"] },
  queue: { label: "Queue", aliases: ["queue", "buffer"] },
  processor: { label: "Service", aliases: ["service", "processor", "seize", "release"] },
  resourcePool: { label: "ResourcePool", aliases: ["resourcepool", "resource pool", "pool"] },
  router: { label: "SelectOutput", aliases: ["selectoutput", "select output", "router"] },
  batch: { label: "Batch", aliases: ["batch"] },
  split: { label: "Split", aliases: ["split", "unbatch"] },
  delay: { label: "Delay", aliases: ["delay"] },
  transportLink: {
    label: "MoveTo",
    aliases: ["moveto", "move to", "path", "transportlink", "transport link", "transport"],
  },
  storage: { label: "Storage", aliases: ["storage"] },
} as const satisfies Readonly<Record<ObjectKind, ObjectKindLabel>>;

const ALIAS_TO_KIND: ReadonlyMap<string, ObjectKind> = new Map(
  (Object.entries(OBJECT_KIND_LABELS) as [ObjectKind, ObjectKindLabel][]).flatMap(([kind, l]) =>
    [kind, l.label, ...l.aliases].map((a) => [a.toLowerCase(), kind] as const),
  ),
);

/** Resolves a kind, display label or alias (case-insensitive) to a kind, or null. */
export function resolveObjectKind(name: string): ObjectKind | null {
  return ALIAS_TO_KIND.get(name.trim().toLowerCase()) ?? null;
}
