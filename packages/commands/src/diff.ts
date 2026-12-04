import { canonicalJson, type Model, markupEntries, type Project } from "@torvel/contracts";
import type { ProjectFiles } from "@torvel/persistence";
import { z } from "zod";

export const DIFF_COLLECTIONS = [
  "project",
  "entityTypes",
  "objects",
  "connections",
  "schedules",
  "assumptions",
  "tables",
  "datasets",
  "statistics",
  "scenarios",
  "viewerParameters",
  "dashboards",
  "layout",
  "dynamics",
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

const isEmptyDiagram = (d: ProjectFiles["dynamics"]["diagram"]) =>
  Object.keys(d.stockFlow).length === 0 && Object.keys(d.statechart).length === 0;

/** The parts of dynamics.json a diff tracks, each one item: sd, abm, couplings, diagram. */
const dynamicsItems = (f: ProjectFiles) => {
  const { sd, abm, couplings } = f.dynamics.model;
  return new Map<string, unknown>([
    ...(sd === undefined ? [] : [["sd", sd] as const]),
    ...(abm === undefined ? [] : [["abm", abm] as const]),
    ...(couplings.length === 0 ? [] : [["couplings", couplings] as const]),
    ...(isEmptyDiagram(f.dynamics.diagram) ? [] : [["diagram", f.dynamics.diagram] as const]),
  ]);
};

/** Semantic diff between two project states (model, scenarios, settings, layout and dynamics). */
export function diffProjects(before: ProjectFiles, after: ProjectFiles): SemanticDiff {
  const b = before.project;
  const a = after.project;
  // Every project field, by where it is diffed: a field added to Project fails to compile here
  // until the diff sees it, as model fields do below.
  const where: { readonly [K in keyof Project]-?: DiffCollection | "version" } = {
    schemaVersion: "version",
    name: "project",
    description: "project",
    runSettings: "project",
    model: "objects",
    scenarios: "scenarios",
    viewerParameters: "viewerParameters",
    dashboards: "dashboards",
  };
  void where;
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
      ...markupEntries(f.layout),
      ...(f.layout.editor === undefined ? [] : [["editor", f.layout.editor] as const]),
      ...(f.layout.movement?.pedestrians === undefined
        ? []
        : [["pedestrians", f.layout.movement.pedestrians] as const]),
      ...(f.layout.movement?.traffic === undefined
        ? []
        : [["traffic", f.layout.movement.traffic] as const]),
    ]);
  // Every model field, by name: a field added to Model fails to compile here until the diff
  // sees it, so an edit to it is never mistaken for "nothing changed" and dropped.
  const items = (m: Model): { readonly [K in keyof Model]-?: Map<string, unknown> } => ({
    entityTypes: byId(m.entityTypes),
    objects: byId(m.objects),
    connections: byId(m.connections),
    schedules: byId(m.schedules),
    assumptions: byId(m.assumptions),
    tables: byId(m.tables ?? []),
    datasets: byId(m.datasets ?? []),
    statistics: byId(m.statistics ?? []),
  });
  const mb = items(b.model);
  const ma = items(a.model);
  const model = (Object.keys(mb) as (keyof Model)[]).flatMap((k) => diffKeyed(k, mb[k], ma[k]));
  return {
    entries: [
      ...diffKeyed("project", projectFields(b), projectFields(a)),
      ...model,
      ...diffKeyed("scenarios", byId(b.scenarios), byId(a.scenarios)),
      ...diffKeyed(
        "viewerParameters",
        byId(b.viewerParameters ?? []),
        byId(a.viewerParameters ?? []),
      ),
      ...diffKeyed("dashboards", byId(b.dashboards ?? []), byId(a.dashboards ?? [])),
      ...diffKeyed("layout", layoutItems(before), layoutItems(after)),
      ...diffKeyed("dynamics", dynamicsItems(before), dynamicsItems(after)),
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

/** What a diff line knows about the model: object names and baseline values. */
export interface DiffModel {
  readonly objects: readonly { readonly id: string; readonly name?: string | undefined }[];
}

type Json0 = Json | undefined;
const isObj = (v: Json0): v is { [k: string]: Json } =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const short = (v: Json0): string => {
  const text = typeof v === "string" ? v : v === undefined ? "none" : canonicalJson(v);
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
};

/** "Assembly · capacity 2 → 3": one scenario patch against the baseline model. */
function patchLine(p: Json, model: DiffModel | undefined): string | null {
  if (!isObj(p) || typeof p.objectId !== "string" || !Array.isArray(p.path)) return null;
  const object = model?.objects.find((o) => o.id === p.objectId);
  const base = p.path.reduce<Json0>(
    (v, k) => (isObj(v) && typeof k === "string" ? v[k] : undefined),
    object as Json0,
  );
  const field = `${object?.name ?? p.objectId} · ${p.path.join(".")}`;
  return base === undefined
    ? `${field} → ${short(p.value)}`
    : `${field} ${short(base)} → ${short(p.value)}`;
}

/** Each field of an item but the ones naming it. */
const fieldsOf =
  (skip: readonly string[]) =>
  (record: Json0): string[] =>
    isObj(record)
      ? Object.entries(record)
          .filter(([k]) => !["id", "name", "kind", ...skip].includes(k))
          .map(([k, v]) => `${k} ${short(v)}`)
      : [short(record)];

/**
 * What an added or removed item holds. Every collection has an entry (the Record type makes a new
 * one fail to compile until it does), so a proposal is never described by its name alone.
 */
const CONTENTS: Readonly<Record<DiffCollection, (record: Json0, model?: DiffModel) => string[]>> = {
  project: fieldsOf([]),
  entityTypes: fieldsOf([]),
  objects: fieldsOf([]),
  connections: (r) => (isObj(r) ? [`${short(r.from)} → ${short(r.to)}`] : []),
  schedules: fieldsOf([]),
  assumptions: fieldsOf([]),
  tables: (r) =>
    isObj(r) && Array.isArray(r.rows) && Array.isArray(r.columns)
      ? [`${r.columns.length} columns`, `${r.rows.length} rows`]
      : [],
  datasets: fieldsOf([]),
  statistics: fieldsOf([]),
  dashboards: (r) => (isObj(r) && Array.isArray(r.items) ? [`${r.items.length} charts`] : []),
  scenarios: (r, model) => [
    ...(isObj(r) && Array.isArray(r.patches) ? r.patches : []).flatMap(
      (p) => patchLine(p, model) ?? [],
    ),
    ...fieldsOf(["patches", "description"])(r),
  ],
  viewerParameters: fieldsOf([]),
  layout: fieldsOf([]),
  dynamics: fieldsOf([]),
};

const SINGULAR: Readonly<Record<DiffCollection, string>> = {
  project: "project",
  entityTypes: "entity type",
  objects: "object",
  connections: "connection",
  schedules: "schedule",
  assumptions: "assumption",
  tables: "table",
  datasets: "dataset",
  statistics: "statistic",
  scenarios: "scenario",
  viewerParameters: "viewer parameter",
  dashboards: "dashboard",
  layout: "layout",
  dynamics: "dynamics part",
};

/**
 * One line per changed item, for people reading CLI output: `+ scenario "Peak demand":
 * Assembly · capacity 2 → 3`. Added and removed items list what they hold; changed ones list the
 * fields that differ. `model` (the baseline) turns object ids into names.
 */
export function describeDiff(diff: SemanticDiff, model?: DiffModel): string[] {
  return diff.entries.map((e) => {
    const record = e.change === "removed" ? e.before : e.after;
    const label = isObj(record) && typeof record.name === "string" ? `"${record.name}"` : e.id;
    const head = `${e.change === "added" ? "+" : e.change === "removed" ? "-" : "~"} ${SINGULAR[e.collection]} ${label}`;
    const parts =
      e.change === "changed" ? changedFields(e, model) : CONTENTS[e.collection](record, model);
    return parts.length === 0 ? head : `${head}: ${parts.join(", ")}`;
  });
}

function changedFields(e: DiffEntry, model: DiffModel | undefined): string[] {
  const b = e.before;
  const a = e.after;
  if (!isObj(b) || !isObj(a)) return [`${short(b)} → ${short(a)}`];
  return [...new Set([...Object.keys(b), ...Object.keys(a)])].flatMap((k) => {
    if (canonicalJson(b[k] ?? null) === canonicalJson(a[k] ?? null)) return [];
    if (e.collection === "scenarios" && k === "patches")
      return CONTENTS.scenarios({ patches: a.patches ?? [] }, model);
    return [`${k} ${short(b[k])} → ${short(a[k])}`];
  });
}
