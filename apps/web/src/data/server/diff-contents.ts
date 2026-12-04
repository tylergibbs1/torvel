import type { DiffCollection } from "@torvel/commands/wire";
import { OBJECT_KIND_LABELS, type ObjectKind } from "@torvel/contracts";
import { t } from "../../locales/t.ts";
import { fieldLabel, type ModelNames, objectName, valueText, words } from "../human-text.ts";
import type { DiffContent } from "../types.ts";

/**
 * What an added or removed model item holds, in the user's words. Every collection a diff can
 * carry has its own entry (the Record type makes a new one fail to compile until it does), so an
 * agent's proposal never reaches the user as a bare name.
 */
type Contents = (record: unknown, names: ModelNames, id: string) => readonly DiffContent[];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Keys that name the item rather than describe it; the row already shows them. */
const NAMING = new Set(["id", "name", "kind"]);

const text = (v: unknown, names: ModelNames) => valueText(v, names) || t("human.none");

/** Each field but the naming ones, labelled as Properties labels them for `kind`. */
const fields =
  (skip: ReadonlySet<string> = NAMING): Contents =>
  (record, names, id) => {
    if (!isRecord(record)) return [{ field: words(id), before: null, after: text(record, names) }];
    const kind =
      typeof record.kind === "string" && record.kind in OBJECT_KIND_LABELS
        ? (record.kind as ObjectKind)
        : undefined;
    return Object.entries(record)
      .filter(([k]) => !skip.has(k))
      .map(([k, v]) => ({ field: fieldLabel(kind, k), before: null, after: text(v, names) }));
  };

/** "Assembly · Servers" for a patch of `proc_assembly` at `["capacity"]`. */
export function patchField(objectId: string, path: readonly string[], names: ModelNames): string {
  const [head = "", ...rest] = path;
  const label = [fieldLabel(names.kind(objectId), head), ...rest.map(words)].join(" ");
  return `${objectName(objectId, names)} · ${label}`;
}

interface Patch {
  readonly objectId: string;
  readonly path: readonly string[];
  readonly value: unknown;
}

const isPatch = (p: unknown): p is Patch =>
  isRecord(p) &&
  typeof p.objectId === "string" &&
  Array.isArray(p.path) &&
  p.path.every((x) => typeof x === "string");

/** A scenario's patches, keyed by object and path. */
export function patchesOf(record: unknown): ReadonlyMap<string, Patch> {
  const list = isRecord(record) && Array.isArray(record.patches) ? record.patches : [];
  return new Map(
    list.filter(isPatch).map((p) => [`${p.objectId}\u0000${p.path.join("\u0000")}`, p]),
  );
}

/** A patched value against the baseline: "Assembly · Servers 2 → 3". */
export function patchContent(
  patch: Patch,
  names: ModelNames,
  before: unknown = names.baseline(patch.objectId, patch.path),
): DiffContent {
  return {
    field: patchField(patch.objectId, patch.path, names),
    before: before === undefined ? null : text(before, names),
    after: text(patch.value, names),
  };
}

const scenario: Contents = (record, names, id) => [
  ...[...patchesOf(record).values()].map((p) => patchContent(p, names)),
  ...fields(new Set([...NAMING, "patches", "description"]))(record, names, id),
];

/** A connection's ends are its name ("Rework → Assembly"); anything else it carries is listed. */
const connection = fields(new Set([...NAMING, "from", "to"]));

/**
 * A dynamics part (the SD model, the agent model, the couplings or the diagram positions) is
 * too large to list field by field, so it reads as counts: "Stocks 2", "Agent types 1".
 */
const dynamicsPart: Contents = (record, _names, id) => {
  if (Array.isArray(record))
    return [{ field: words(id), before: null, after: String(record.length) }];
  if (!isRecord(record)) return [];
  return Object.entries(record).flatMap(([k, v]) => {
    const count = Array.isArray(v)
      ? v.length
      : id === "diagram" && isRecord(v)
        ? Object.keys(v).length
        : null;
    return count === null ? [] : [{ field: words(k), before: null, after: String(count) }];
  });
};

/** A table reads as its size; its cells are too many to list. */
const tableSize: Contents = (record) =>
  isRecord(record) && Array.isArray(record.columns) && Array.isArray(record.rows)
    ? [
        { field: t("diff.tableColumns"), before: null, after: String(record.columns.length) },
        { field: t("diff.tableRows"), before: null, after: String(record.rows.length) },
      ]
    : [];

/** An expression with each quoted object id read as the object's name: `contents("Raw queue")`. */
const named = (expr: string, names: ModelNames) =>
  expr.replace(/"([a-z][a-z0-9_]*)"/g, (whole, id: string) =>
    names.name(id) === undefined ? whole : `"${objectName(id, names)}"`,
  );

/** A dataset or statistic: its fields, with object ids in its expressions read as names. */
const observer: Contents = (record, names, id) =>
  fields()(
    isRecord(record)
      ? Object.fromEntries(
          Object.entries(record).map(([k, v]) => [
            k,
            typeof v === "string" && k !== "at" ? named(v, names) : v,
          ]),
        )
      : record,
    names,
    id,
  );

export const CONTENTS: Readonly<Record<DiffCollection, Contents>> = {
  project: fields(),
  entityTypes: fields(),
  objects: fields(),
  connections: connection,
  schedules: fields(),
  assumptions: fields(),
  tables: tableSize,
  datasets: observer,
  statistics: observer,
  dashboards: fields(),
  scenarios: scenario,
  viewerParameters: fields(),
  layout: fields(),
  dynamics: dynamicsPart,
};
