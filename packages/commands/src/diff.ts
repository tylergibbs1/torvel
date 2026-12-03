import { canonicalJson } from "@unbuilt/contracts";
import type { ProjectFiles } from "@unbuilt/persistence";
import { z } from "zod";

export const DIFF_COLLECTIONS = [
  "project",
  "entityTypes",
  "objects",
  "connections",
  "schedules",
  "assumptions",
  "scenarios",
  "layout",
] as const;
export const DiffCollection = z.enum(DIFF_COLLECTIONS);
export type DiffCollection = z.infer<typeof DiffCollection>;

export const DiffEntry = z
  .object({
    collection: DiffCollection,
    id: z.string(),
    change: z.enum(["added", "removed", "changed"]),
    before: z.json().optional(),
    after: z.json().optional(),
  })
  .strict();
export type DiffEntry = z.infer<typeof DiffEntry>;

/** Per-item before/after of a model change, ordered by collection then id. */
export const SemanticDiff = z.object({ entries: z.array(DiffEntry) }).strict();
export type SemanticDiff = z.infer<typeof SemanticDiff>;

type Json = z.infer<ReturnType<typeof z.json>>;

const asJson = (v: unknown): Json => JSON.parse(canonicalJson(v)) as Json;

function diffKeyed(
  collection: DiffCollection,
  before: ReadonlyMap<string, unknown>,
  after: ReadonlyMap<string, unknown>,
): DiffEntry[] {
  const out: DiffEntry[] = [];
  const ids = [...new Set([...before.keys(), ...after.keys()])].sort();
  for (const id of ids) {
    const b = before.get(id);
    const a = after.get(id);
    if (b === undefined && a !== undefined) {
      out.push({ collection, id, change: "added", after: asJson(a) });
    } else if (a === undefined && b !== undefined) {
      out.push({ collection, id, change: "removed", before: asJson(b) });
    } else if (canonicalJson(a) !== canonicalJson(b)) {
      out.push({ collection, id, change: "changed", before: asJson(b), after: asJson(a) });
    }
  }
  return out;
}

const byId = <T extends { id: string }>(items: readonly T[]) =>
  new Map<string, unknown>(items.map((x) => [x.id, x]));

/** Semantic diff between two project states (model, scenarios, settings and layout). */
export function diffProjects(before: ProjectFiles, after: ProjectFiles): SemanticDiff {
  const b = before.project;
  const a = after.project;
  const projectFields = (p: typeof a) =>
    new Map<string, unknown>(
      Object.entries({
        name: p.name,
        description: p.description,
        runSettings: p.runSettings,
      }).filter(([, v]) => v !== undefined),
    );
  const layoutItems = (f: ProjectFiles) =>
    new Map<string, unknown>([
      ...Object.entries(f.layout.objects).map(([id, p]) => [id, p] as const),
      ...f.layout.paths.map((p) => [`path:${p.id}`, p] as const),
      ...(f.layout.editor === undefined ? [] : [["editor", f.layout.editor] as const]),
    ]);
  return {
    entries: [
      ...diffKeyed("project", projectFields(b), projectFields(a)),
      ...diffKeyed("entityTypes", byId(b.model.entityTypes), byId(a.model.entityTypes)),
      ...diffKeyed("objects", byId(b.model.objects), byId(a.model.objects)),
      ...diffKeyed("connections", byId(b.model.connections), byId(a.model.connections)),
      ...diffKeyed("schedules", byId(b.model.schedules), byId(a.model.schedules)),
      ...diffKeyed("assumptions", byId(b.model.assumptions), byId(a.model.assumptions)),
      ...diffKeyed("scenarios", byId(b.scenarios), byId(a.scenarios)),
      ...diffKeyed("layout", layoutItems(before), layoutItems(after)),
    ],
  };
}

/** One-line human summary, e.g. "objects: +1 ~2; connections: -1". */
export function summarizeDiff(diff: SemanticDiff): string {
  const parts: string[] = [];
  for (const c of DIFF_COLLECTIONS) {
    const es = diff.entries.filter((e) => e.collection === c);
    if (es.length === 0) continue;
    const n = (k: DiffEntry["change"]) => es.filter((e) => e.change === k).length;
    const bits = [
      n("added") ? `+${n("added")}` : "",
      n("changed") ? `~${n("changed")}` : "",
      n("removed") ? `-${n("removed")}` : "",
    ].filter(Boolean);
    parts.push(`${c}: ${bits.join(" ")}`);
  }
  return parts.length ? parts.join("; ") : "no changes";
}
