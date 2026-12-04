import {
  DELAYS,
  type DelaySpec,
  FUNCTIONS,
  isConstant,
  isFunction,
  isReserved,
} from "./builtins.ts";
import { canonical, type Expr, ParseError, parseExpr } from "./expr.ts";
import type { LookupTable, SdIssue, SdModel } from "./schema.ts";

export type VarKind = "stock" | "flow" | "aux" | "parameter";

export interface Var {
  readonly kind: VarKind;
  /** The name as the model spells it. */
  readonly name: string;
  readonly slot: number;
  /** `stocks.Population.initial` and the like, for issues. */
  readonly path: string;
  /** Stock: initial value. Flow, aux: equation. Parameter: its value as a number node. */
  readonly expr: Expr;
  readonly units: string | undefined;
  readonly lookup: LookupTable | undefined;
  readonly inflows: readonly number[];
  readonly outflows: readonly number[];
}

export interface Table extends LookupTable {
  readonly name: string;
  readonly units?: string | undefined;
}

export interface DelayNode {
  readonly call: Extract<Expr, { kind: "call" }>;
  readonly spec: DelaySpec;
  readonly order: number;
  /** Offset of its first hidden stock in the state vector. */
  readonly base: number;
}

export interface Resolved {
  readonly vars: readonly Var[];
  readonly byKey: ReadonlyMap<string, Var>;
  /** Named lookups by upper-case canonical name (how calls spell them). */
  readonly tables: ReadonlyMap<string, Table>;
  /** Flow and aux slots in evaluation order. */
  readonly order: readonly number[];
  readonly stocks: readonly Var[];
  readonly delays: readonly DelayNode[];
  readonly delayOf: ReadonlyMap<Expr, DelayNode>;
  /** User stocks plus hidden delay stocks. */
  readonly stateSize: number;
}

export type ResolveResult =
  | { readonly ok: true; readonly resolved: Resolved }
  | { readonly ok: false; readonly issues: readonly SdIssue[] };

const MAX_ORDER = 100;

interface Draft {
  kind: VarKind;
  name: string;
  path: string;
  source: number | string;
  units: string | undefined;
  lookup: LookupTable | undefined;
  inflows: readonly string[];
  outflows: readonly string[];
}

function drafts(model: SdModel): Draft[] {
  const base = { lookup: undefined, inflows: [], outflows: [] };
  return [
    ...model.stocks.map((s) => ({
      ...base,
      kind: "stock" as const,
      name: s.name,
      path: `stocks.${s.name}.initial`,
      source: s.initial,
      units: s.units,
      inflows: s.inflows,
      outflows: s.outflows,
    })),
    ...model.flows.map((f) => ({
      ...base,
      kind: "flow" as const,
      name: f.name,
      path: `flows.${f.name}.equation`,
      source: f.equation,
      units: f.units,
    })),
    ...model.auxes.map((a) => ({
      ...base,
      kind: "aux" as const,
      name: a.name,
      path: `auxes.${a.name}.equation`,
      source: a.equation,
      units: a.units,
      lookup: a.lookup,
    })),
    ...model.parameters.map((p) => ({
      ...base,
      kind: "parameter" as const,
      name: p.name,
      path: `parameters.${p.name}.value`,
      source: p.value,
      units: p.units,
    })),
  ];
}

/** Calls each sub-expression; `instant` is false inside a delay's input and initial value. */
function walk(e: Expr, visit: (e: Expr, instant: boolean) => void, instant = true): void {
  visit(e, instant);
  switch (e.kind) {
    case "unary":
      walk(e.arg, visit, instant);
      return;
    case "binary":
      walk(e.left, visit, instant);
      walk(e.right, visit, instant);
      return;
    case "if":
      walk(e.cond, visit, instant);
      walk(e.then, visit, instant);
      walk(e.else, visit, instant);
      return;
    case "call": {
      const delay = isFunction(e.fn) ? DELAYS[e.fn] : undefined;
      e.args.forEach((a, i) => {
        // A delay's output depends on its own stocks and its delay time, not on its input.
        const held = delay !== undefined && (i === 0 || i === (delay.order === null ? 3 : 2));
        walk(a, visit, instant && !held);
      });
      return;
    }
    default:
      return;
  }
}

/** Resolves names, calls, flows and the evaluation order; reports every problem found. */
export function resolveModel(model: SdModel): ResolveResult {
  const issues: SdIssue[] = [];
  const issue = (code: SdIssue["code"], path: string, message: string) =>
    issues.push({ code, path, message });

  const tables = new Map<string, Table>();
  const seen = new Map<string, string>();
  const claim = (name: string, path: string) => {
    const key = canonical(name);
    const other = seen.get(key);
    if (other !== undefined) issue("duplicate_name", path, `${name} is also defined at ${other}`);
    else if (isReserved(key)) issue("reserved_name", path, `${name} is a reserved word`);
    seen.set(key, path);
    return key;
  };
  for (const l of model.lookups) {
    claim(l.name, `lookups.${l.name}`);
    tables.set(canonical(l.name).toUpperCase(), l);
  }

  const parsed = drafts(model).map((d) => {
    const key = claim(d.name, d.path);
    let expr: Expr = { kind: "num", value: 0 };
    if (typeof d.source === "number") expr = { kind: "num", value: d.source };
    else {
      try {
        expr = parseExpr(d.source);
      } catch (err) {
        if (!(err instanceof ParseError)) throw err;
        issue("syntax", d.path, `${err.message} at character ${err.offset + 1}`);
      }
    }
    return { d, key, expr };
  });
  const byDraftKey = new Map(parsed.map((p, slot) => [p.key, { ...p, slot }]));
  const slotOf = (name: string) => byDraftKey.get(canonical(name));

  const vars: Var[] = parsed.map(({ d, expr }, slot) => {
    const flowSlots = (names: readonly string[], side: string) =>
      names.flatMap((n) => {
        const target = slotOf(n);
        if (target?.d.kind !== "flow") {
          issue("not_a_flow", `stocks.${d.name}.${side}`, `${n} is not a flow of this model`);
          return [];
        }
        return [target.slot];
      });
    return {
      kind: d.kind,
      name: d.name,
      slot,
      path: d.path,
      expr,
      units: d.units,
      lookup: d.lookup,
      inflows: flowSlots(d.inflows, "inflows"),
      outflows: flowSlots(d.outflows, "outflows"),
    };
  });
  const byKey = new Map(parsed.map((p, slot) => [p.key, vars[slot] as Var]));

  for (const side of ["inflows", "outflows"] as const) {
    const owner = new Map<number, string>();
    for (const s of vars) {
      for (const f of s[side]) {
        const before = owner.get(f);
        const name = (vars[f] as Var).name;
        if (before !== undefined) {
          issue("flow_twice", `stocks.${s.name}.${side}`, `${name} is already in ${before}`);
        }
        owner.set(f, `stocks.${before ?? s.name}.${side}`);
      }
    }
  }

  // Names, calls and delays.
  const delays: DelayNode[] = [];
  const delayOf = new Map<Expr, DelayNode>();
  const stockCount = model.stocks.length;
  let stateSize = stockCount;
  for (const v of vars) {
    walk(v.expr, (e) => {
      if (e.kind === "ref" && !byKey.has(e.name) && !isConstant(e.name)) {
        issue("unknown_name", v.path, `${e.name} is not a variable of this model`);
      }
      if (e.kind !== "call") return;
      if (tables.has(e.fn)) {
        if (e.args.length !== 1) issue("arity", v.path, `${e.fn} takes one input`);
        return;
      }
      if (!isFunction(e.fn)) {
        const known = Object.keys(FUNCTIONS).join(", ");
        issue("unknown_function", v.path, `${e.fn} is not a function here; known: ${known}`);
        return;
      }
      const [min, max] = FUNCTIONS[e.fn];
      if (e.args.length < min || e.args.length > max) {
        const want = min === max ? `${min}` : `${min} to ${max}`;
        issue("arity", v.path, `${e.fn} takes ${want} arguments, not ${e.args.length}`);
        return;
      }
      const spec = DELAYS[e.fn];
      if (spec === undefined) return;
      let order = spec.order;
      if (order === null) {
        const n = e.args[2] as Expr;
        if (n.kind !== "num" || !Number.isInteger(n.value) || n.value < 1 || n.value > MAX_ORDER) {
          issue("not_constant", v.path, `the order of ${e.fn} must be a whole number 1–100`);
          return;
        }
        order = n.value;
      }
      const node = { call: e, spec, order, base: stateSize };
      stateSize += order;
      delays.push(node);
      delayOf.set(e, node);
    });
  }

  // Flows and auxes that depend on each other within an instant must form no loop.
  const instantDeps = new Map<number, number[]>();
  for (const v of vars) {
    if (v.kind !== "flow" && v.kind !== "aux") continue;
    const deps: number[] = [];
    walk(v.expr, (e, instant) => {
      if (!instant || e.kind !== "ref") return;
      const d = byKey.get(e.name);
      if (d && (d.kind === "flow" || d.kind === "aux")) deps.push(d.slot);
    });
    instantDeps.set(v.slot, deps);
  }
  const order: number[] = [];
  const mark = new Map<number, "doing" | "done">();
  const visit = (slot: number, stack: number[]) => {
    if (mark.get(slot) === "done") return;
    if (mark.get(slot) === "doing") {
      const cycle = [...stack.slice(stack.indexOf(slot)), slot].map((s) => (vars[s] as Var).name);
      issue(
        "algebraic_loop",
        (vars[slot] as Var).path,
        `${cycle.join(" → ")} depend on each other with no stock or delay between them`,
      );
      return;
    }
    mark.set(slot, "doing");
    for (const d of instantDeps.get(slot) ?? []) visit(d, [...stack, slot]);
    mark.set(slot, "done");
    order.push(slot);
  };
  for (const slot of instantDeps.keys()) visit(slot, []);

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    resolved: {
      vars,
      byKey,
      tables,
      order,
      stocks: vars.filter((v) => v.kind === "stock"),
      delays,
      delayOf,
      stateSize,
    },
  };
}
