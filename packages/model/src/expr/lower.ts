import {
  type Cell,
  type Column,
  MS_PER_TIME_UNIT,
  type Table,
  type TimeUnit,
} from "@torvel/contracts";
import {
  DRAW_FNS,
  type DrawFn,
  type EngineExpr,
  MATH_FNS,
  type MathFn,
  type ProbeTarget,
} from "@torvel/engine";
import type { Expr } from "./ast.ts";
import { type ExprScope, isStateFunction, lookupTarget, stateTarget } from "./check.ts";

// Lowers a checked expression to the engine's form: attribute names become indices per entity
// type, durations milliseconds, and lookups maps built once at compile time.

export interface Lowering {
  readonly scope: ExprScope;
  /** Index of attribute `name` in each entity type (by type index); null where a type lacks it. */
  attrIndexByType(name: string): readonly (number | null)[];
  /** Where a state function's object is, in observer fields (absent elsewhere). */
  probeTarget?(id: string): ProbeTarget;
}

const isMath = (fn: string): fn is MathFn => (MATH_FNS as readonly string[]).includes(fn);
const isDraw = (fn: string): fn is DrawFn => (DRAW_FNS as readonly string[]).includes(fn);

/** A cell as an expression reads it: durations in milliseconds, everything else as stored. */
function cellValue(column: Column, cell: Cell): number | string {
  return column.type === "duration" && typeof cell === "number"
    ? cell * MS_PER_TIME_UNIT[column.unit]
    : cell;
}

const lookupMaps = new WeakMap<Table, Map<string, Map<number | string, number | string>>>();

/** Value by key, first row first; built once per table and column pair. */
function lookupMap(
  table: Table,
  key: number,
  value: number,
): Map<number | string, number | string> {
  let byPair = lookupMaps.get(table);
  if (byPair === undefined) {
    byPair = new Map();
    lookupMaps.set(table, byPair);
  }
  const id = `${key}:${value}`;
  const cached = byPair.get(id);
  if (cached !== undefined) return cached;
  const keyColumn = table.columns[key] as Column;
  const valueColumn = table.columns[value] as Column;
  const map = new Map<number | string, number | string>();
  for (const row of table.rows) {
    const k = cellValue(keyColumn, row[key] as Cell);
    if (!map.has(k)) map.set(k, cellValue(valueColumn, row[value] as Cell));
  }
  byPair.set(id, map);
  return map;
}

export function lowerExpression(e: Expr, cx: Lowering): EngineExpr {
  const lower = (x: Expr) => lowerExpression(x, cx);
  switch (e.kind) {
    case "number":
    case "string":
    case "bool":
      return { op: "const", value: e.value };
    case "duration":
      return { op: "const", value: e.value * MS_PER_TIME_UNIT[e.unit] };
    case "name":
      return { op: "attr", indexByType: cx.attrIndexByType(e.name) };
    case "unary":
      return { op: e.op === "-" ? "neg" : "not", a: lower(e.operand) };
    case "binary": {
      const a = lower(e.left);
      const b = lower(e.right);
      switch (e.op) {
        case "and":
        case "or":
          return { op: e.op, a, b };
        case "=":
        case "!=":
        case "<":
        case "<=":
        case ">":
        case ">=":
          return { op: "cmp", fn: e.op, a, b };
        default:
          return { op: "arith", fn: e.op, a, b };
      }
    }
    case "if":
      return {
        op: "if",
        test: lower(e.test),
        yes: lower(e.yes),
        no: lower(e.no),
      };
    case "call": {
      if (e.fn === "now") return { op: "now" };
      if (isStateFunction(e.fn)) {
        const target = stateTarget(e, cx.scope);
        if (target === null) return { op: "probe", probe: { kind: e.fn as "wip" } };
        if (cx.probeTarget === undefined)
          throw new Error(`lowerExpression: ${e.fn} outside an observer field`);
        return {
          op: "probe",
          probe: {
            kind: e.fn as "contents",
            target: cx.probeTarget(target.id),
          },
        };
      }
      if (e.fn === "lookup") {
        const { table, key, value } = lookupTarget(e, cx.scope);
        const fallback = e.args[4];
        return {
          op: "lookup",
          rows: lookupMap(table, key, value),
          key: lower(e.args[2] as Expr),
          fallback: fallback === undefined ? null : lower(fallback),
        };
      }
      const args = e.args.map(lower);
      if (isMath(e.fn)) return { op: "math", fn: e.fn, args };
      if (isDraw(e.fn)) return { op: "draw", fn: e.fn, args };
      throw new Error(`lowerExpression: unchecked function ${e.fn}`);
    }
  }
}

/** A time field's expression in milliseconds: a plain number counts in the field's `unit`. */
export function lowerTiming(
  e: Expr,
  type: "number" | "duration",
  unit: TimeUnit,
  cx: Lowering,
): EngineExpr {
  const lowered = lowerExpression(e, cx);
  return type === "duration"
    ? lowered
    : { op: "arith", fn: "*", a: lowered, b: { op: "const", value: MS_PER_TIME_UNIT[unit] } };
}
