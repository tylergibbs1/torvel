import {
  AmountUnit,
  FlowRateUnit,
  LengthUnit,
  OBJECT_KIND_LABELS,
  type ObjectKind,
  SpeedUnit,
  TimeUnit,
} from "@torvel/contracts";
import { type PlainMessageId, t } from "../locales/t.ts";

/**
 * Model data in the user's words: block names instead of ids, field labels instead of contract
 * keys, values with their units. Every surface that shows a model change or a validation issue
 * (Agent activity diffs, approval toasts, Problems) formats through here, so an id like
 * `proc_cutting` or a key like `processTime` never reaches the screen.
 */

/** What the formatter knows about the model: an id's display name and kind, when it has one. */
export interface ModelNames {
  name(id: string): string | undefined;
  kind(id: string): ObjectKind | undefined;
  /** A connection's ends, for "Rework → Assembly". */
  ends(id: string): { readonly from: string; readonly to: string } | undefined;
  /** An object's baseline value at `path`, for a scenario's "Servers 2 → 3". */
  baseline(id: string, path: readonly string[]): unknown;
}

export const NO_NAMES: ModelNames = {
  name: () => undefined,
  kind: () => undefined,
  ends: () => undefined,
  baseline: () => undefined,
};

/** Builds the lookup from a model's objects and connections. */
export function modelNames(model: {
  readonly objects: readonly {
    readonly id: string;
    readonly name?: string;
    readonly kind: ObjectKind;
  }[];
  readonly connections: readonly {
    readonly id: string;
    readonly from: string;
    readonly to: string;
  }[];
}): ModelNames {
  const objects = new Map(model.objects.map((o) => [o.id, o]));
  const connections = new Map(model.connections.map((c) => [c.id, c]));
  return {
    name: (id) => objects.get(id)?.name,
    kind: (id) => objects.get(id)?.kind,
    ends: (id) => connections.get(id),
    baseline: (id, path) =>
      path.reduce<unknown>(
        (v, key) =>
          typeof v === "object" && v !== null ? (v as Record<string, unknown>)[key] : undefined,
        objects.get(id),
      ),
  };
}

/** The display label of a kind: "Service" for `processor`. */
export const kindLabel = (kind: ObjectKind): string => OBJECT_KIND_LABELS[kind].label;

const isKind = (k: string): k is ObjectKind => k in OBJECT_KIND_LABELS;

/** "camelCase" or "snake_case" as sentence-case words: "processTime" → "Process time". */
export function words(key: string): string {
  const spaced = key
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** An object's name, never its id: the id's words when the model does not know it. */
export function objectName(id: string, names: ModelNames, own?: string): string {
  const named = own ?? names.name(id);
  if (named !== undefined && named !== "") return named;
  const ends = names.ends(id);
  if (ends !== undefined) return connectionName(ends, names);
  return words(id);
}

/** "Rework → Assembly". */
export function connectionName(
  ends: { readonly from: string; readonly to: string },
  names: ModelNames,
): string {
  return t("human.connection", {
    from: objectName(ends.from, names),
    to: objectName(ends.to, names),
  });
}

/** Contract keys whose label differs from their words, per kind, as Properties shows them. */
const FIELD_LABEL: Partial<Record<ObjectKind | "any", Readonly<Record<string, PlainMessageId>>>> = {
  any: { name: "props.name", capacity: "props.capacity", schedule: "human.field.schedule" },
  source: {
    interarrival: "props.interarrivalTime",
    maxArrivals: "props.maxArrivals",
    entityType: "human.field.entityType",
  },
  processor: {
    capacity: "props.servers",
    processTime: "props.delayTime",
    resources: "props.resources",
    downtime: "props.downtime",
    maintenance: "props.maintenance",
  },
  queue: { capacity: "props.capacity", discipline: "props.order", whenFull: "props.whenFull" },
  delay: { duration: "props.delayTime" },
  batch: { size: "props.batchSize", outputEntityType: "human.field.entityType" },
  split: { count: "props.copies", outputEntityType: "human.field.entityType" },
  router: { rule: "props.routing" },
  transportLink: { travel: "props.movement" },
};

/** A field's label: "Servers" for a Service's `capacity`, else the key in words. */
export function fieldLabel(kind: ObjectKind | undefined, key: string): string {
  const id = (kind && FIELD_LABEL[kind]?.[key]) ?? FIELD_LABEL.any?.[key];
  return id === undefined ? words(key) : t(id);
}

/** A number as typed: up to two places, true minus sign. */
const trimmedNumber = (n: number) => String(Number(n.toFixed(2))).replace("-", "\u2212");

/** Every unit a contract quantity carries, so a new one reads as a quantity without an edit here. */
const UNITS: ReadonlySet<string> = new Set<string>([
  ...TimeUnit.options,
  ...LengthUnit.options,
  ...SpeedUnit.options,
  ...AmountUnit.options,
  ...FlowRateUnit.options,
  "m/s2",
]);
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown) => (typeof v === "number" ? trimmedNumber(v) : valueText(v, NO_NAMES));

/** Distributions as typed in Properties: "triangular(2, 3, 5) min". */
function distributionText(d: Record<string, unknown>): string | null {
  const unit = typeof d.unit === "string" ? ` ${d.unit}` : "";
  switch (d.kind) {
    case "constant":
      return `${num(d.value)}${unit}`;
    case "uniform":
      return `uniform(${num(d.min)}, ${num(d.max)})${unit}`;
    case "triangular":
      return `triangular(${num(d.min)}, ${num(d.mode)}, ${num(d.max)})${unit}`;
    case "exponential":
      return `exponential(${num(d.mean)})${unit}`;
    case "lognormal":
      return `lognormal(${num(d.mean)}, ${num(d.sd)})${unit}`;
    case "erlang":
      return `erlang(${num(d.k)}, ${num(d.mean)})${unit}`;
    case "empirical":
      return Array.isArray(d.values) ? `empirical(${d.values.map(num).join(", ")})${unit}` : null;
    default:
      return null;
  }
}

/** Any model value in words, with ids replaced by names; long values are cut at 60 characters. */
export function valueText(v: unknown, names: ModelNames): string {
  const text = rawValueText(v, names);
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}

function rawValueText(v: unknown, names: ModelNames): string {
  if (v === undefined || v === null) return t("human.none");
  if (typeof v === "number") return trimmedNumber(v);
  if (typeof v === "boolean") return t(v ? "human.yes" : "human.no");
  if (typeof v === "string") {
    const named = names.name(v) ?? (names.ends(v) ? objectName(v, names) : undefined);
    if (named !== undefined) return named;
    // Contract enum values (`queueAtSource`, `fifo`) and stray ids read as words.
    return /^[a-z][a-z0-9]*([A-Z_][a-z0-9]*)+$/.test(v) || /^[a-z]+$/.test(v) ? words(v) : v;
  }
  if (Array.isArray(v)) {
    if (v.length === 0) return t("human.none");
    return v.map((x) => rawValueText(x, names)).join(", ");
  }
  if (isRecord(v)) {
    if (v.kind === "unbounded") return t("human.unlimited");
    if (v.kind === "finite" && typeof v.value === "number") return trimmedNumber(v.value);
    const dist = distributionText(v);
    if (dist !== null) return dist;
    if (typeof v.value === "number" && typeof v.unit === "string" && UNITS.has(v.unit))
      return `${trimmedNumber(v.value)} ${v.unit}`;
    if (typeof v.pool === "string" && typeof v.quantity === "number")
      return `${objectName(v.pool, names)} × ${v.quantity}`;
    if (typeof v.to === "string" && typeof v.weight === "number")
      return `${objectName(v.to, names)} ${trimmedNumber(v.weight)}`;
    return Object.entries(v)
      .filter(([k]) => k !== "kind")
      .map(([k, x]) => `${words(k)} ${rawValueText(x, names)}`)
      .join(", ");
  }
  return String(v);
}

/**
 * A validation message from the engine in display words. The engine writes objects as
 * `processor "proc_cutting"`, connections as `Connection "c_x"`, other ids in quotes and field
 * keys bare; each is replaced by its name, label or words.
 */
export function issueText(message: string, names: ModelNames): string {
  return message
    .replace(/\bConnection "([^"]+)"/g, (_, id: string) =>
      t("human.connectionNamed", { name: objectName(id, names) }),
    )
    .replace(/\b([a-z][A-Za-z]*) "([^"]+)"/g, (whole, kind: string, id: string) =>
      isKind(kind) ? `${kindLabel(kind)} ${objectName(id, names)}` : whole,
    )
    .replace(/\b(?:[Pp]ool|[Ss]chedule|[Pp]ath|[Ll]ayout path) "([^"]+)"/g, (whole, id: string) =>
      whole.replace(`"${id}"`, objectName(id, names)),
    )
    .replace(/"([^"]+)"/g, (whole, id: string) =>
      /^[a-z][a-z0-9_]*$/.test(id) ? `“${objectName(id, names)}”` : whole,
    )
    .replace(/\b[a-z]+(?:[A-Z][a-z0-9]*)+\b/g, (key) => words(key).toLowerCase())
    .replace(/ -> /g, " → ");
}
