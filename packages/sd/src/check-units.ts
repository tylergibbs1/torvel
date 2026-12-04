import { isConstant } from "./builtins.ts";
import type { Expr } from "./expr.ts";
import type { Resolved, Var } from "./resolve.ts";
import type { SdIssue } from "./schema.ts";
import { type Dims, parseUnits, UnitsSyntaxError, units } from "./units.ts";

/**
 * Checks that every equation is dimensionally consistent with the units declared on
 * its variable, and that each flow is its stock's units per time unit. Undeclared
 * units and bare numbers are unknown and match anything, so a model may declare
 * units gradually.
 */
export function checkUnits(r: Resolved, timeUnits: string): SdIssue[] {
  const issues: SdIssue[] = [];
  let time: Dims;
  try {
    time = parseUnits(timeUnits);
  } catch {
    issues.push({ code: "units", path: "time.units", message: `cannot read "${timeUnits}"` });
    return issues;
  }
  const declared = new Map<number, Dims>();
  for (const v of r.vars) {
    if (v.units === undefined) continue;
    try {
      declared.set(v.slot, parseUnits(v.units));
    } catch (err) {
      if (!(err instanceof UnitsSyntaxError)) throw err;
      issues.push({
        code: "units",
        path: v.path.replace(/\.[a-z]+$/, ".units"),
        message: err.message,
      });
    }
  }
  const tableUnits = new Map<string, Dims | null>();
  for (const [key, t] of r.tables) {
    if (t.units === undefined) continue;
    try {
      tableUnits.set(key, parseUnits(t.units));
    } catch (err) {
      if (!(err instanceof UnitsSyntaxError)) throw err;
      issues.push({ code: "units", path: `lookups.${t.name}.units`, message: err.message });
    }
  }

  const show = (d: Dims) => units.format(d);
  for (const v of r.vars) {
    const say = (message: string) => issues.push({ code: "units", path: v.path, message });
    const same = (a: Dims | null, b: Dims | null, what: string): Dims | null => {
      if (a === null) return b;
      if (b !== null && !units.equal(a, b)) say(`${what}: ${show(a)} vs ${show(b)}`);
      return a;
    };
    const dimensionless = (a: Dims | null, what: string) => {
      if (a !== null && a.size > 0) say(`${what} needs a dimensionless argument, got ${show(a)}`);
    };
    const infer = (e: Expr): Dims | null => {
      switch (e.kind) {
        case "num":
          return null;
        case "ref": {
          if (isConstant(e.name)) {
            return e.name === "pi" ? units.none : time;
          }
          const target = r.byKey.get(e.name) as Var;
          return declared.get(target.slot) ?? null;
        }
        case "unary": {
          const a = infer(e.arg);
          if (e.op === "not") return units.none;
          return a;
        }
        case "if":
          infer(e.cond);
          return same(infer(e.then), infer(e.else), "IF branches differ");
        case "binary": {
          const [a, b] = [infer(e.left), infer(e.right)];
          switch (e.op) {
            case "+":
            case "-":
              return same(a, b, `cannot ${e.op === "+" ? "add" : "subtract"}`);
            case "mod":
              return same(a, b, "MOD needs equal units");
            case "*":
              return a && b && units.times(a, b);
            case "/":
              return a && b && units.over(a, b);
            case "^":
              if (e.right.kind === "num" && Number.isInteger(e.right.value)) {
                return a && units.power(a, e.right.value);
              }
              dimensionless(a, "a non-integer power");
              return units.none;
            case "and":
            case "or":
              return units.none;
            default:
              same(a, b, "cannot compare");
              return units.none;
          }
        }
        case "call": {
          const args = e.args.map(infer);
          const [a, b] = [args[0] ?? null, args[1] ?? null];
          if (r.tables.has(e.fn)) return tableUnits.get(e.fn) ?? null;
          switch (e.fn) {
            case "EXP":
            case "LN":
            case "LOG10":
              dimensionless(a, e.fn);
              return units.none;
            case "SQRT":
              return a && halve(a);
            case "MIN":
            case "MAX":
              return same(a, b, `${e.fn} arguments differ`);
            case "IF_THEN_ELSE":
              return same(b, args[2] ?? null, "IF branches differ");
            case "STEP":
              same(b, time, "STEP time");
              return a;
            case "RAMP":
              same(b, time, "RAMP start");
              return a && units.times(a, time);
            case "PULSE":
              same(b, time, "PULSE time");
              return a && units.over(a, time);
            case "DELAY1":
            case "DELAY3":
            case "DELAYN":
            case "SMTH1":
            case "SMTH3":
            case "SMTHN":
              same(b, time, `${e.fn} delay time`);
              return a;
            default:
              return a;
          }
        }
      }
    };
    const got = infer(v.expr);
    const want = declared.get(v.slot);
    if (want !== undefined && got !== null && !units.equal(want, got)) {
      say(`the equation gives ${show(got)} but ${v.name} is declared in ${show(want)}`);
    }
    if (v.kind === "stock" && want !== undefined) {
      const rate = units.over(want, time);
      for (const f of [...v.inflows, ...v.outflows]) {
        const flowUnits = declared.get(f);
        if (flowUnits !== undefined && !units.equal(flowUnits, rate)) {
          const flow = r.vars[f] as Var;
          issues.push({
            code: "units",
            path: flow.path.replace(/\.equation$/, ".units"),
            message: `${flow.name} is in ${show(flowUnits)} but ${v.name} needs ${show(rate)}`,
          });
        }
      }
    }
  }
  return issues;
}

function halve(a: Dims): Dims | null {
  const out = new Map<string, number>();
  for (const [k, v] of a) {
    if (v % 2 !== 0) return null;
    out.set(k, v / 2);
  }
  return out;
}
