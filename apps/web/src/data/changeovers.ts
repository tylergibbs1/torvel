import { SECONDS_PER_UNIT, type TimeUnit } from "./distribution.ts";
import type { Duration, Setup } from "./types.ts";

/** A changeover table in one unit: `cells[from][to]`, null where the pair is not listed. */
export interface SetupGrid {
  unit: TimeUnit;
  cells: readonly (readonly (number | null)[])[];
  otherwise: number | null;
}

const convert = (d: Duration, unit: TimeUnit) =>
  Number(((d.value * SECONDS_PER_UNIT[d.unit]) / SECONDS_PER_UNIT[unit]).toPrecision(12));

/** The table for these entity types, in the unit of the first listed time (minutes if none). */
export function setupGrid(setup: Setup, types: readonly string[]): SetupGrid {
  const unit = setup.changeovers[0]?.time.unit ?? setup.otherwise?.unit ?? "min";
  return {
    unit,
    cells: types.map((from) =>
      types.map((to) => {
        const c = setup.changeovers.find((x) => x.from === from && x.to === to);
        return c ? convert(c.time, unit) : null;
      }),
    ),
    otherwise: setup.otherwise === null ? null : convert(setup.otherwise, unit),
  };
}

/** Back to changeovers: every filled cell is a listed pair, in the table's unit. */
export function gridSetup(grid: SetupGrid, types: readonly string[]): Setup {
  const time = (value: number): Duration => ({ value, unit: grid.unit });
  return {
    changeovers: types.flatMap((from, i) =>
      types.flatMap((to, j) => {
        const v = grid.cells[i]?.[j];
        return v === null || v === undefined ? [] : [{ from, to, time: time(v) }];
      }),
    ),
    otherwise: grid.otherwise === null ? null : time(grid.otherwise),
  };
}

/** A cell's text as a time: blank clears it, anything else must be a number ≥ 0. */
export function parseCell(text: string): number | null | "invalid" {
  const s = text.trim().replace(",", ".");
  if (s === "") return null;
  const v = Number(s);
  return Number.isFinite(v) && v >= 0 ? v : "invalid";
}

const isLabel = (s: string) => s.trim() !== "" && parseCell(s) === "invalid";

/**
 * Cells copied from a spreadsheet (tab-separated rows). A header row or a first column of
 * type names is dropped; text that is not a time leaves its cell as it was (`"invalid"`).
 */
export function pastedCells(text: string): (number | null | "invalid")[][] {
  let rows = text
    .replace(/\r/g, "")
    .replace(/\n$/, "")
    .split("\n")
    .map((r) => r.split("\t"));
  if (rows[0]?.every((c) => c.trim() === "" || isLabel(c))) rows = rows.slice(1);
  if (rows.length > 0 && rows.every((r) => isLabel(r[0] ?? ""))) rows = rows.map((r) => r.slice(1));
  return rows.map((r) => r.map(parseCell));
}

/** `grid` with `pasted` laid over it from (row, col); cells past the edge are dropped. */
export function pasteInto(
  grid: SetupGrid,
  pasted: readonly (readonly (number | null | "invalid")[])[],
  row: number,
  col: number,
): SetupGrid {
  return {
    ...grid,
    cells: grid.cells.map((r, i) =>
      r.map((v, j) => {
        const p = pasted[i - row]?.[j - col];
        return p === undefined || p === "invalid" ? v : p;
      }),
    ),
  };
}

/** Every time converted to `unit`, so changing the unit keeps the durations. */
export function withUnit(grid: SetupGrid, unit: TimeUnit): SetupGrid {
  const to = (v: number | null) =>
    v === null ? null : convert({ value: v, unit: grid.unit }, unit);
  return { unit, cells: grid.cells.map((r) => r.map(to)), otherwise: to(grid.otherwise) };
}
