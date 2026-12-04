import { z } from "zod";
import { Belt } from "./belt.ts";
import {
  GROUND_LEVEL,
  Level,
  Network,
  SpaceArea,
  type SpaceMarkup,
  Underlay,
  Wall,
} from "./space.ts";

/** One piece of space markup, as `model.apply` sets it (adds, or replaces the one with its id). */
export const MarkupItem = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("level"), level: Level }).strict(),
  z.object({ kind: z.literal("network"), network: Network }).strict(),
  z.object({ kind: z.literal("wall"), wall: Wall }).strict(),
  z.object({ kind: z.literal("area"), area: SpaceArea }).strict(),
  z
    .object({ kind: z.literal("underlay"), underlay: Underlay })
    .strict()
    .describe("One underlay per level; it replaces the level's underlay."),
  z
    .object({ kind: z.literal("belt"), belt: Belt })
    .strict()
    .describe("The belt drawn for the conveyor with the same id."),
]);
export type MarkupItem = z.infer<typeof MarkupItem>;
export type MarkupKind = MarkupItem["kind"];
export const MARKUP_KINDS = ["level", "network", "wall", "area", "underlay", "belt"] as const;

const FIELD = {
  level: "levels",
  network: "networks",
  wall: "walls",
  area: "areas",
  underlay: "underlays",
  belt: "belts",
} as const satisfies Record<MarkupKind, keyof SpaceMarkup>;

/** The key of an item within its kind: its id, or for an underlay its level ("ground" when absent). */
function keyOf(kind: MarkupKind, value: unknown): string {
  const v = value as { id?: string; level?: string };
  return kind === "underlay" ? (v.level ?? GROUND_LEVEL) : (v.id ?? "");
}

function itemValue(item: MarkupItem): unknown {
  switch (item.kind) {
    case "level":
      return item.level;
    case "network":
      return item.network;
    case "wall":
      return item.wall;
    case "area":
      return item.area;
    case "underlay":
      return item.underlay;
    case "belt":
      return item.belt;
  }
}

/** Every markup item as `kind:key` → value, in a stable order: what diffs and approvals show. */
export function markupEntries(m: SpaceMarkup): [string, unknown][] {
  return MARKUP_KINDS.flatMap((kind) =>
    (m[FIELD[kind]] as readonly unknown[]).map(
      (v) => [`${kind}:${keyOf(kind, v)}`, v] as [string, unknown],
    ),
  );
}

/** Splits a `kind:key` entry id; null when it is not a markup entry. */
export function markupEntryId(id: string): { kind: MarkupKind; key: string } | null {
  const at = id.indexOf(":");
  const kind = id.slice(0, at) as MarkupKind;
  return at > 0 && (MARKUP_KINDS as readonly string[]).includes(kind)
    ? { kind, key: id.slice(at + 1) }
    : null;
}

/**
 * The markup with the `kind` item keyed `key` replaced by `value`, added at the end when new,
 * or removed when `value` is undefined. Not validated: parse the layout after.
 */
export function withMarkup<M extends SpaceMarkup>(
  m: M,
  kind: MarkupKind,
  key: string,
  value: unknown,
): M {
  const field = FIELD[kind];
  const items = m[field] as readonly unknown[];
  const at = items.findIndex((v) => keyOf(kind, v) === key);
  const next =
    value === undefined
      ? items.filter((_, i) => i !== at)
      : at < 0
        ? [...items, value]
        : items.map((v, i) => (i === at ? value : v));
  return { ...m, [field]: next };
}

/** `withMarkup` for one item as `model.apply` sends it. */
export function setMarkup<M extends SpaceMarkup>(m: M, item: MarkupItem): M {
  const value = itemValue(item);
  return withMarkup(m, item.kind, keyOf(item.kind, value), value);
}

/** Whether the markup has the `kind` item keyed `key`. */
export function hasMarkup(m: SpaceMarkup, kind: MarkupKind, key: string): boolean {
  return (m[FIELD[kind]] as readonly unknown[]).some((v) => keyOf(kind, v) === key);
}
