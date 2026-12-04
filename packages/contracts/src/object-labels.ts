import type { ObjectKind } from "./model.ts";

/**
 * Why a label may be shown (docs/CLEAN-ROOM.md "Vocabulary"): an established,
 * non-proprietary term with a named source, or a recorded maintainer decision.
 */
export type LabelBasis =
  | { readonly kind: "precedent"; readonly source: string }
  | { readonly kind: "maintainer"; readonly reason: string };

export interface ObjectKindLabel {
  /** Display label, chosen under docs/CLEAN-ROOM.md "Vocabulary". */
  readonly label: string;
  /** Names accepted (case-insensitive) as aliases of the kind in commands and search. */
  readonly aliases: readonly string[];
  readonly basis: LabelBasis;
}

/** Short functional names kept for familiarity by maintainer decision (docs/CLEAN-ROOM.md). */
const FAMILIAR_NAME: LabelBasis = {
  kind: "maintainer",
  reason:
    "Short functional name kept for familiarity; no copied text, icons or behaviour descriptions.",
};

/**
 * Display vocabulary per object kind. Contract `kind` values stay neutral;
 * UIs and command docs show `label` and accept `aliases`. Aliases may include
 * names users bring from other tools, but those never become labels.
 */
export const OBJECT_KIND_LABELS = {
  source: {
    label: "Source",
    aliases: ["source"],
    basis: {
      kind: "precedent",
      source: "Source/sink of network-flow theory; JaamSim EntityGenerator",
    },
  },
  sink: {
    label: "Sink",
    aliases: ["sink", "exit"],
    basis: { kind: "precedent", source: "Source/sink of network-flow theory; JaamSim EntitySink" },
  },
  queue: {
    label: "Queue",
    aliases: ["queue", "buffer"],
    basis: { kind: "precedent", source: "Queueing theory; GPSS QUEUE, SIMAN QUEUE, JaamSim Queue" },
  },
  processor: {
    label: "Service",
    aliases: ["service", "processor"],
    basis: {
      kind: "precedent",
      source: "Queueing theory service station; GPSS/SIMAN SEIZE-RELEASE; JaamSim Server",
    },
  },
  resourcePool: {
    label: "ResourcePool",
    aliases: ["resourcepool", "resource pool", "pool"],
    basis: { kind: "precedent", source: "JaamSim ResourcePool (Apache-2.0); SimPy Resource" },
  },
  router: {
    label: "Select Output",
    aliases: ["selectoutput", "select output", "router"],
    basis: FAMILIAR_NAME,
  },
  batch: {
    label: "Batch",
    aliases: ["batch"],
    basis: {
      kind: "precedent",
      source: "SIMAN BATCH/GROUP; Ciw batching; batch arrivals in queueing theory",
    },
  },
  split: {
    label: "Split",
    aliases: ["split", "copies"],
    basis: { kind: "precedent", source: "GPSS SPLIT, SIMAN SPLIT" },
  },
  delay: {
    label: "Delay",
    aliases: ["delay"],
    basis: { kind: "precedent", source: "SIMAN DELAY; JaamSim EntityDelay; SimPy timeout" },
  },
  transportLink: {
    label: "Move To",
    aliases: ["moveto", "move to", "path", "transportlink", "transport link", "transport"],
    basis: FAMILIAR_NAME,
  },
  storage: {
    label: "Storage",
    aliases: ["storage"],
    basis: { kind: "precedent", source: "GPSS STORAGE; SimPy Store" },
  },
  seize: {
    label: "Seize",
    aliases: ["seize", "acquire", "request"],
    basis: {
      kind: "precedent",
      source: "GPSS (1961) SEIZE, SIMAN SEIZE, JaamSim Seize, SimPy request",
    },
  },
  release: {
    label: "Release",
    aliases: ["release", "free"],
    basis: {
      kind: "precedent",
      source: "GPSS (1961) RELEASE, SIMAN RELEASE, JaamSim Release, SimPy release",
    },
  },
  gate: {
    label: "Gate",
    aliases: ["gate", "hold", "takt"],
    basis: { kind: "precedent", source: "GPSS (1961) GATE, JaamSim EntityGate" },
  },
  match: {
    label: "Match",
    aliases: ["match", "pair"],
    basis: { kind: "precedent", source: "GPSS (1961) MATCH, SIMAN MATCH" },
  },
  assemble: {
    label: "Assemble",
    aliases: ["assemble", "assembly", "combine", "bom"],
    basis: { kind: "precedent", source: "GPSS (1961) ASSEMBLE; bill of materials (APICS)" },
  },
  unbatch: {
    label: "Unbatch",
    aliases: ["unbatch", "separate", "disassemble"],
    basis: {
      kind: "precedent",
      source: "SIMAN SEPARATE (split existing batch); batch/unbatch in batch-process scheduling",
    },
  },
  assign: {
    label: "Assign",
    aliases: ["assign", "set attribute", "set"],
    basis: { kind: "precedent", source: "SIMAN ASSIGN, GPSS (1961) ASSIGN, JaamSim Assign" },
  },
  measureStart: {
    label: "Measure start",
    aliases: ["measure start", "time start", "timer start", "mark"],
    basis: { kind: "precedent", source: "GPSS (1961) MARK, SIMAN MARK and TALLY interval" },
  },
  measureEnd: {
    label: "Measure end",
    aliases: ["measure end", "time end", "timer end", "tally"],
    basis: { kind: "precedent", source: "GPSS (1961) TABULATE of an M1 interval, SIMAN TALLY" },
  },
} as const satisfies Readonly<Record<ObjectKind, ObjectKindLabel>>;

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
