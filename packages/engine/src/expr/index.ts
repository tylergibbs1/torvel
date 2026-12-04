import { TorvelError } from "@torvel/contracts";
import { exp, log, log1p } from "../det-math.ts";
import type { Entity } from "../entity.ts";
import { normalQuantile } from "../normal-quantile.ts";
import type { Pcg32 } from "../rng.ts";
import { roundHalfEven } from "../rounding.ts";
import { sampleTicks, type TickDistribution } from "../sampling.ts";

/**
 * A compiled expression (docs/expressions.md), checked and resolved by `@torvel/model`:
 * attributes are indices per entity type, tables are maps, durations are milliseconds.
 * Evaluation is pure apart from `draw`, which takes uniforms from the field's own stream.
 */
export type EngineExpr =
  | { readonly op: "const"; readonly value: number | string | boolean }
  /** Attribute index for each entity type (by type index); null if the type lacks it. */
  | { readonly op: "attr"; readonly indexByType: readonly (number | null)[] }
  | { readonly op: "now" }
  | { readonly op: "neg" | "not"; readonly a: EngineExpr }
  | {
      readonly op: "arith";
      readonly fn: "+" | "-" | "*" | "/" | "%" | "^";
      readonly a: EngineExpr;
      readonly b: EngineExpr;
    }
  | {
      readonly op: "cmp";
      readonly fn: "=" | "!=" | "<" | "<=" | ">" | ">=";
      readonly a: EngineExpr;
      readonly b: EngineExpr;
    }
  | { readonly op: "and" | "or"; readonly a: EngineExpr; readonly b: EngineExpr }
  | {
      readonly op: "if";
      readonly test: EngineExpr;
      readonly yes: EngineExpr;
      readonly no: EngineExpr;
    }
  | { readonly op: "math"; readonly fn: MathFn; readonly args: readonly EngineExpr[] }
  | { readonly op: "draw"; readonly fn: DrawFn; readonly args: readonly EngineExpr[] }
  /** A reading of the running model (datasets and statistics only; see `Probe`). */
  | { readonly op: "probe"; readonly probe: Probe }
  | {
      readonly op: "lookup";
      /** Value column by key; the first row with a key wins. */
      readonly rows: ReadonlyMap<number | string, number | string>;
      readonly key: EngineExpr;
      readonly fallback: EngineExpr | null;
    };

/** Where a probe reads: a flow object or a resource pool, by index. */
export type ProbeTarget =
  | { readonly kind: "node"; readonly index: number }
  | { readonly kind: "pool"; readonly index: number };

/**
 * A state function of an observer field: entities in the system, completions and arrivals in the
 * observation window, an object's contents (units in use for a pool), entries and exits in the
 * window, or its state as text.
 */
export type Probe =
  | { readonly kind: "wip" | "completed" | "arrivals" }
  | {
      readonly kind: "contents" | "entered" | "exited" | "state";
      readonly target: ProbeTarget;
    };

/** Reads probes from a running simulation. */
export interface ProbeReader {
  read(probe: Probe): number | string;
}

export const MATH_FNS = [
  "min",
  "max",
  "abs",
  "floor",
  "ceil",
  "round",
  "sqrt",
  "ln",
  "exp",
] as const;
export type MathFn = (typeof MATH_FNS)[number];
export const DRAW_FNS = [
  "random",
  "uniform",
  "triangular",
  "exponential",
  "normal",
  "lognormal",
  "erlang",
] as const;
export type DrawFn = (typeof DRAW_FNS)[number];

/** Largest Erlang phase count an expression may draw (as for distributions). */
const MAX_PHASES = 1000;

/** What an expression reads: the entity (null in fields without one), the clock and its stream. */
export interface ExprEnv {
  readonly entity: Entity | null;
  readonly now: number;
  readonly rng: Pcg32;
  /** The running model, for observer fields; absent elsewhere, where no probe compiles. */
  readonly probes?: ProbeReader;
}

/** An attribute the entity's type lacks, or a lookup key the table lacks with no default. */
export const MISSING: unique symbol = Symbol("missing");
export type ExprValue = number | string | boolean | typeof MISSING;

/** A compiled expression with the field it fills, for run errors. */
export interface FieldExpr {
  readonly expr: EngineExpr;
  /** `object.field`, named in errors. */
  readonly where: string;
}

function fail(where: string, what: string): never {
  throw new TorvelError("expression_failed", `${where}: ${what}`);
}

/** Exponentiation from exactly rounded steps: squaring for whole exponents, exp/log no. */
function power(a: number, b: number): number {
  if (Number.isInteger(b) && Math.abs(b) <= 1024) {
    let result = 1;
    let base = a;
    for (let n = Math.abs(b); n > 0; n = Math.floor(n / 2)) {
      if (n % 2 === 1) result *= base;
      base *= base;
    }
    return b < 0 ? 1 / result : result;
  }
  if (a > 0) return exp(b * log(a));
  if (a === 0) return b > 0 ? 0 : Number.POSITIVE_INFINITY;
  return Number.NaN;
}

function draw(fn: DrawFn, x: readonly number[], env: ExprEnv, where: string): number {
  const [a = 0, b = 0, c = 0] = x;
  const u = () => env.rng.nextOpen01();
  switch (fn) {
    case "random":
      return u();
    case "uniform":
      if (!(a <= b)) fail(where, `uniform(${a}, ${b}) needs min <= max`);
      return a + (b - a) * u();
    case "triangular": {
      if (!(a <= b && b <= c && a < c))
        fail(where, `triangular(${a}, ${b}, ${c}) needs min <= mode <= max and min < max`);
      const p = u();
      return p < (b - a) / (c - a)
        ? a + Math.sqrt(p * (c - a) * (b - a))
        : c - Math.sqrt((1 - p) * (c - a) * (c - b));
    }
    case "exponential":
      if (!(a >= 0)) fail(where, `exponential(${a}) needs a mean >= 0`);
      return -a * log(u());
    case "normal":
      if (!(b >= 0)) fail(where, `normal(${a}, ${b}) needs sd >= 0`);
      return a + b * normalQuantile(u());
    case "lognormal": {
      if (!(a > 0 && b > 0)) fail(where, `lognormal(${a}, ${b}) needs mean > 0 and sd > 0`);
      const cv = b / a;
      const variance = log1p(cv * cv);
      return exp(log(a) - variance / 2 + Math.sqrt(variance) * normalQuantile(u()));
    }
    case "erlang": {
      if (!(Number.isInteger(a) && a >= 1 && a <= MAX_PHASES))
        fail(where, `erlang(${a}, …) needs a whole number of phases from 1 to ${MAX_PHASES}`);
      if (!(b >= 0)) fail(where, `erlang(${a}, ${b}) needs a mean >= 0`);
      let sum = 0;
      for (let i = 0; i < a; i++) sum += log(u());
      return (-b / a) * sum;
    }
  }
}

function math(fn: MathFn, x: readonly number[]): number {
  const [a = 0] = x;
  switch (fn) {
    case "min":
      return Math.min(...x);
    case "max":
      return Math.max(...x);
    case "abs":
      return Math.abs(a);
    case "floor":
      return Math.floor(a);
    case "ceil":
      return Math.ceil(a);
    case "round":
      return roundHalfEven(a);
    case "sqrt":
      return Math.sqrt(a);
    case "ln":
      return log(a);
    case "exp":
      return exp(a);
  }
}

/**
 * The value of `e`, or MISSING when it reads an attribute the entity lacks or a table key that
 * is not there (no default). `and`, `or` and `if` evaluate left to right and stop once the
 * result is known, so a branch not taken neither reads nor draws.
 */
export function evaluate(e: EngineExpr, env: ExprEnv, where: string): ExprValue {
  const num = (x: EngineExpr) => evaluate(x, env, where) as number | typeof MISSING;
  switch (e.op) {
    case "const":
      return e.value;
    case "attr": {
      const entity = env.entity;
      if (entity === null) return MISSING;
      const at = e.indexByType[entity.type];
      return at === null || at === undefined ? MISSING : (entity.attrs[at] ?? MISSING);
    }
    case "now":
      return env.now;
    case "neg": {
      const a = num(e.a);
      return a === MISSING ? a : -a;
    }
    case "not": {
      const a = evaluate(e.a, env, where);
      return a === MISSING ? a : !a;
    }
    case "arith": {
      const a = num(e.a);
      if (a === MISSING) return a;
      const b = num(e.b);
      if (b === MISSING) return b;
      switch (e.fn) {
        case "+":
          return a + b;
        case "-":
          return a - b;
        case "*":
          return a * b;
        case "/":
          return a / b;
        case "%":
          return a % b;
        case "^":
          return power(a, b);
      }
      break;
    }
    case "cmp": {
      const a = evaluate(e.a, env, where);
      if (a === MISSING) return a;
      const b = evaluate(e.b, env, where);
      if (b === MISSING) return b;
      switch (e.fn) {
        case "=":
          return a === b;
        case "!=":
          return a !== b;
        case "<":
          return a < b;
        case "<=":
          return a <= b;
        case ">":
          return a > b;
        case ">=":
          return a >= b;
      }
      break;
    }
    case "and":
    case "or": {
      const a = evaluate(e.a, env, where);
      if (a === MISSING || a === (e.op === "or")) return a;
      return evaluate(e.b, env, where);
    }
    case "if": {
      const test = evaluate(e.test, env, where);
      if (test === MISSING) return test;
      return evaluate(test ? e.yes : e.no, env, where);
    }
    case "math":
    case "draw": {
      const args: number[] = [];
      for (const arg of e.args) {
        const v = num(arg);
        if (v === MISSING) return v;
        args.push(v);
      }
      return e.op === "math" ? math(e.fn, args) : draw(e.fn, args, env, where);
    }
    case "probe":
      return env.probes === undefined ? MISSING : env.probes.read(e.probe);
    case "lookup": {
      const key = evaluate(e.key, env, where);
      if (key === MISSING) return key;
      const hit = typeof key === "boolean" ? undefined : e.rows.get(key);
      if (hit !== undefined) return hit;
      return e.fallback === null ? MISSING : evaluate(e.fallback, env, where);
    }
  }
}

/** A duration-valued field in whole ticks; a missing, negative or non-finite value fails the run. */
function evaluateTicks(f: FieldExpr, env: ExprEnv): number {
  const v = evaluate(f.expr, env, f.where);
  if (v === MISSING) fail(f.where, "the expression read a value this entity does not have");
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0)
    fail(f.where, `the expression gave ${String(v)} ms; a duration must be finite and >= 0`);
  return roundHalfEven(v);
}

/** A condition: holds only when it evaluates to true (a missing value does not hold). */
export function holds(f: FieldExpr, env: ExprEnv): boolean {
  return evaluate(f.expr, env, f.where) === true;
}

/** A time field: a distribution, or an expression evaluated for the entity. */
export type EngineTiming =
  | TickDistribution
  | { readonly kind: "expression"; readonly field: FieldExpr };

/** One sample of a time field, in ticks. */
export function sampleTiming(
  t: EngineTiming,
  rng: Pcg32,
  entity: Entity | null,
  now: number,
): number {
  return t.kind === "expression"
    ? evaluateTicks(t.field, { entity, now, rng })
    : sampleTicks(t, rng);
}

/** An attribute value from an expression: missing stays missing; a number must be finite. */
export function attributeValue(f: FieldExpr, env: ExprEnv): number | string | typeof MISSING {
  const v = evaluate(f.expr, env, f.where);
  if (v === MISSING || typeof v === "string") return v;
  if (typeof v !== "number" || !Number.isFinite(v))
    fail(f.where, `the expression gave ${String(v)}; an attribute needs a finite number or text`);
  return v;
}
