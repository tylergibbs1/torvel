import type * as C from "@torvel/contracts";
import type { Layout, ModelObject, Project } from "@torvel/contracts";
import { MS_PER_TIME_UNIT } from "@torvel/contracts";
import type { BlockKind, Duration } from "../../types.ts";

/** What the server holds for the open project: `project.json` and `layout.json`. */
export interface ServerFiles {
  readonly project: Project;
  readonly layout: Layout;
}

/** Rounds away binary noise from derived values (rates, ratios) so they read back exactly. */
export const round12 = (n: number) => Number(n.toPrecision(12));

export function meanOf(d: C.Distribution): Duration {
  const value = (() => {
    switch (d.kind) {
      case "constant":
        return d.value;
      case "uniform":
        return (d.min + d.max) / 2;
      case "triangular":
        return (d.min + d.mode + d.max) / 3;
      case "exponential":
      case "lognormal":
      case "erlang":
        return d.mean;
      case "empirical": {
        const w = d.weights ?? d.values.map(() => 1);
        const total = w.reduce((a, b) => a + b, 0);
        return d.values.reduce((sum, v, i) => sum + v * (w[i] ?? 0), 0) / total;
      }
    }
  })();
  return { value: round12(value), unit: d.unit };
}

export const msOf = (d: { value: number; unit: C.TimeUnit }) => d.value * MS_PER_TIME_UNIT[d.unit];

/**
 * Parameter names differ where the editor uses modelling vocabulary and the model
 * follows the engine. Assumption subjects and problem fields are translated
 * through this table; names not listed are the same on both sides.
 */
const FIELD_NAMES: Partial<Record<BlockKind, Readonly<Record<string, string>>>> = {
  source: { arrivals: "interarrival", limit: "maxArrivals" },
  processor: { duration: "processTime", servers: "capacity" },
  router: { probabilityTrue: "rule" },
  split: { copies: "count" },
  transportLink: { speed: "travel" },
};

export function modelField(kind: BlockKind, uiKey: string): string {
  return FIELD_NAMES[kind]?.[uiKey] ?? uiKey;
}

export function uiField(kind: BlockKind, field: string): string {
  const table = FIELD_NAMES[kind] ?? {};
  return Object.keys(table).find((k) => table[k] === field) ?? field;
}

export const objectsById = (project: Project): ReadonlyMap<string, ModelObject> =>
  new Map(project.model.objects.map((o) => [o.id, o]));

/** Queue id → processor id for queues drawn inside their processor, when the pairing is intact. */
export function embeddedQueues(files: ServerFiles): ReadonlyMap<string, string> {
  const objects = objectsById(files.project);
  const out = new Map<string, string>();
  for (const [queue, proc] of Object.entries(files.layout.editor?.embeddedQueues ?? {})) {
    const q = objects.get(queue);
    const p = objects.get(proc);
    const linked = files.project.model.connections.some((c) => c.from === queue && c.to === proc);
    if (q?.kind === "queue" && p?.kind === "processor" && linked) out.set(queue, proc);
  }
  return out;
}

const SLUG = /^[a-z][a-z0-9_]{0,63}$/;
export const isSlug = (s: string) => SLUG.test(s);

/** A slug based on `text` that is not in `taken` (and is added to it). */
export function freshSlug(text: string, taken: Set<string>): string {
  let base = text
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .slice(0, 58);
  if (base === "") base = "x";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  taken.add(id);
  return id;
}

/** Order-insensitive structural equality for JSON-like values. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => sameJson(x, b[i]));
  }
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return (
    ka.length === kb.length &&
    ka.every((k) => sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
  );
}

/** Reads a record keyed by the model's branded ids with the editor's plain ids. */
export const keyed = <V>(record: Readonly<Record<string, V>>): Readonly<Record<string, V>> =>
  record;
