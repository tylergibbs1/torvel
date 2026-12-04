import type { Model, ObjectOfKind, RackStructure } from "@torvel/contracts";
import type { Stop } from "@torvel/engine";
import { aisleGrid, metres } from "./geometry.ts";

// An Order Picking object's order lines, read from its table (docs/simulation-semantics.md,
// "Storage and lifting"): each row is one line of the order its key names, at an aisle and bay.

type PickTour = ObjectOfKind<"pickTour">;

export interface OrderLines {
  readonly aisles: { readonly x: readonly number[]; readonly length: number };
  /** Lines by order key, in table order. */
  readonly orders: readonly { readonly key: number | string; readonly lines: readonly Stop[] }[];
  /** Whether the keys are numbers (else text). */
  readonly numericKeys: boolean;
}

export type OrderProblem =
  | { readonly kind: "rack"; readonly rack: string }
  | { readonly kind: "table"; readonly table: string }
  | { readonly kind: "column"; readonly column: string; readonly needs: string }
  | {
      readonly kind: "place";
      readonly row: number;
      readonly what: "aisle" | "bay";
      readonly max: number;
    };

/** The rack's aisles and every order's lines, or what is wrong with them. */
export function orderLines(
  model: Model,
  tour: PickTour,
): { ok: true; lines: OrderLines } | { ok: false; problem: OrderProblem } {
  const rack = model.objects.find((o) => o.id === tour.rack);
  if (rack?.kind !== "rack") return { ok: false, problem: { kind: "rack", rack: tour.rack } };
  const table = model.tables?.find((t) => t.id === tour.lines.table);
  if (table === undefined)
    return { ok: false, problem: { kind: "table", table: tour.lines.table } };
  const column = (name: string) => table.columns.findIndex((c) => c.name === name);
  const order = column(tour.lines.order);
  const aisle = column(tour.lines.aisle);
  const bay = column(tour.lines.bay);
  for (const [at, name, needs] of [
    [order, tour.lines.order, "a column of the table"],
    [aisle, tour.lines.aisle, "a number column"],
    [bay, tour.lines.bay, "a number column"],
  ] as const) {
    if (at < 0 || (needs === "a number column" && table.columns[at]?.type !== "number"))
      return { ok: false, problem: { kind: "column", column: name, needs } };
  }
  const s: RackStructure = rack.structure;
  const bays = s.kind === "rack" ? s.bays : s.lanes;
  const { pitch, length } = aisleGrid(s);
  const bayLength = metres(s.kind === "rack" ? s.bayWidth : s.laneWidth);
  const byKey = new Map<number | string, { aisle: number; y: number }[]>();
  for (const [r, row] of table.rows.entries()) {
    const a = row[aisle];
    const b = row[bay];
    if (typeof a !== "number" || !Number.isInteger(a) || a < 1 || a > s.aisles)
      return { ok: false, problem: { kind: "place", row: r + 1, what: "aisle", max: s.aisles } };
    if (typeof b !== "number" || !Number.isInteger(b) || b < 1 || b > bays)
      return { ok: false, problem: { kind: "place", row: r + 1, what: "bay", max: bays } };
    const key = row[order] as number | string;
    const lines = byKey.get(key) ?? [];
    lines.push({ aisle: a - 1, y: (b - 0.5) * bayLength });
    byKey.set(key, lines);
  }
  return {
    ok: true,
    lines: {
      aisles: { x: Array.from({ length: s.aisles }, (_, i) => i * pitch), length },
      orders: [...byKey].map(([key, lines]) => ({ key, lines })),
      numericKeys: table.columns[order]?.type === "number",
    },
  };
}
