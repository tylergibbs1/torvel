import {
  closest,
  Distribution,
  type Distribution as DistributionValue,
  Duration,
  type Duration as DurationValue,
  MAX_ERLANG_PHASES,
  type TimeUnit,
} from "@torvel/contracts";
import { type ExprIssue, exprMessage } from "./expression-issues.ts";

/**
 * Text forms for durations and distributions, shared by GUI fields, CLI and MCP.
 * A tiny tokenizer and fixed grammar; nothing is evaluated.
 *
 *   duration      := number unit                    "12 s", "1.5min"
 *   distribution  := number unit                    constant
 *                  | name "(" args ")" unit
 *   name          := constant | uniform | triangular | exponential | lognormal
 *                  | lognormal_log | erlang | empirical
 *   args          := number ("," number)*  |  empirical: value[":" weight] ("," ...)*
 *
 * `triangular(min, mode, max)`; AnyLogic's `triangular(min, max, mode)` order is
 * accepted when only that reading is valid. `exponential(mean)` takes the mean
 * (not a rate). `lognormal(mean, sd)` takes the mean and standard deviation of
 * the duration; `lognormal_log(mu, sigma)` takes the underlying normal's
 * parameters (mu = mean of ln(value in the unit), may be negative) and is stored
 * as the equivalent mean and sd. `erlang(k, mean)`: k phases (1..1000) with total
 * mean `mean` (rate per phase k / mean).
 * Units: ms, s/sec/seconds, min/minutes, h/hr/hours.
 *
 * Conditions (agent statechart guards) share the tokenizer:
 *
 *   condition     := comparison ("and" comparison)*        "infected > 0 and age >= 18"
 *   comparison    := quantity op number                    op: < <= > >= = !=
 *   quantity      := name                                  the agent's own variable
 *                  | neighbors "(" [state] ")"             how many neighbours (in state)
 *                  | neighbor_share "(" [state] ")"        what share of neighbours (in state)
 *                  | similar "(" name ")"                  share of neighbours with the same value
 *
 * This is the only parser of the language: the editor's fields call it too (a lint rule in
 * apps/web/scripts/check-ui-discipline.ts refuses another one there).
 */

export type ExprResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      /** What is wrong, as data; `message` is its English wording. */
      readonly issue: ExprIssue;
      readonly message: string;
      readonly offset: number;
    };

const MAX_LENGTH = 4000;
const MAX_ARGS = 1000;

const UNIT_ALIASES: Readonly<Record<string, TimeUnit>> = {
  ms: "ms",
  millisecond: "ms",
  milliseconds: "ms",
  s: "s",
  sec: "s",
  secs: "s",
  second: "s",
  seconds: "s",
  min: "min",
  mins: "min",
  minute: "min",
  minutes: "min",
  h: "h",
  hr: "h",
  hrs: "h",
  hour: "h",
  hours: "h",
};

export const DISTRIBUTION_FUNCTIONS = [
  "constant",
  "uniform",
  "triangular",
  "exponential",
  "lognormal",
  "lognormal_log",
  "erlang",
  "empirical",
] as const;

/** How each function is written, for arity messages. */
const SIGNATURE: Readonly<Record<(typeof DISTRIBUTION_FUNCTIONS)[number], string>> = {
  constant: "constant(value)",
  uniform: "uniform(min, max)",
  triangular: "triangular(min, mode, max)",
  exponential: "exponential(mean)",
  lognormal: "lognormal(mean, sd)",
  lognormal_log: "lognormal_log(mu, sigma)",
  erlang: "erlang(k, mean)",
  empirical: "empirical(v1, v2, …)",
};

type Token =
  | { kind: "num"; value: number; at: number; raw: string }
  | { kind: "ident"; value: string; at: number; raw: string }
  | { kind: "punct"; value: "(" | ")" | "," | ":"; at: number; raw: string }
  | { kind: "op"; value: CompareOp; at: number; raw: string };

const COMPARE_OPS = ["<=", ">=", "!=", "<", ">", "="] as const;
export type CompareOp = (typeof COMPARE_OPS)[number];

class ExprError extends Error {
  readonly issue: ExprIssue;
  readonly offset: number;
  constructor(issue: ExprIssue, offset: number) {
    super(exprMessage(issue));
    this.issue = issue;
    this.offset = offset;
  }
}

function tokenize(text: string): Token[] {
  if (text.length > MAX_LENGTH) throw new ExprError({ code: "tooLong", max: MAX_LENGTH }, 0);
  const tokens: Token[] = [];
  const re =
    /\s*(?:(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|-?\.\d+)|([A-Za-z_][A-Za-z0-9_]*)|([(),:])|(<=|>=|!=|<|>|=))/y;
  let at = 0;
  while (at < text.length) {
    if (/^\s*$/.test(text.slice(at))) break;
    re.lastIndex = at;
    const m = re.exec(text);
    const start = at + (text.slice(at).length - text.slice(at).trimStart().length);
    if (!m) throw new ExprError({ code: "unexpectedChar", char: text[start] ?? "" }, start);
    const raw = m[0].trim();
    if (m[1] !== undefined) tokens.push({ kind: "num", value: Number(m[1]), at: start, raw });
    else if (m[2] !== undefined)
      tokens.push({ kind: "ident", value: m[2].toLowerCase(), at: start, raw });
    else if (m[3] !== undefined)
      tokens.push({ kind: "punct", value: m[3] as "(" | ")" | "," | ":", at: start, raw });
    else tokens.push({ kind: "op", value: m[4] as CompareOp, at: start, raw });
    at = re.lastIndex;
  }
  return tokens;
}

class Parser {
  private i = 0;
  private readonly tokens: readonly Token[];
  private readonly text: string;
  private readonly end: number;
  constructor(tokens: readonly Token[], text: string) {
    this.tokens = tokens;
    this.text = text;
    this.end = text.length;
  }

  /** Text after a complete expression, named by what it follows. */
  trailing(at: number): ExprError {
    return new ExprError({ code: "trailing", head: this.text.slice(0, at).trim() }, at);
  }

  peek(): Token | undefined {
    return this.tokens[this.i];
  }
  next(): Token | undefined {
    return this.tokens[this.i++];
  }
  offset(): number {
    return this.peek()?.at ?? this.end;
  }
  /** Only `lognormal_log`'s mu may be negative; everywhere else a sign is an error. */
  number(signed = false): number {
    const t = this.peek();
    if (t === undefined || (t.kind === "punct" && t.value === "(")) {
      throw new ExprError({ code: "missingClose" }, this.end);
    }
    if (t.kind !== "num") throw new ExprError({ code: "notNumber", text: t.raw }, t.at);
    this.i++;
    if (!signed && t.value < 0) throw new ExprError({ code: "negative" }, t.at);
    return t.value;
  }
  punct(p: "(" | ")" | "," | ":"): boolean {
    const t = this.peek();
    if (t?.kind === "punct" && t.value === p) {
      this.i++;
      return true;
    }
    return false;
  }
  unit(defaultUnit: TimeUnit | undefined): TimeUnit {
    const t = this.peek();
    if (t === undefined) {
      if (defaultUnit) return defaultUnit;
      throw new ExprError({ code: "needUnit" }, this.end);
    }
    if (t.kind !== "ident") throw this.trailing(t.at);
    const unit = UNIT_ALIASES[t.value];
    const call = this.tokens[this.i + 1];
    if (!unit && call?.kind === "punct" && call.value === "(") throw this.trailing(t.at);
    if (!unit) throw new ExprError({ code: "unknownUnit", unit: t.raw }, t.at);
    this.i++;
    return unit;
  }
  done(): void {
    const t = this.peek();
    if (t) throw this.trailing(t.at);
  }
}

function run<T>(text: string, f: (p: Parser) => T): ExprResult<T> {
  try {
    const p = new Parser(tokenize(text), text);
    const value = f(p);
    p.done();
    return { ok: true, value };
  } catch (err) {
    if (err instanceof ExprError)
      return { ok: false, issue: err.issue, message: err.message, offset: err.offset };
    throw err;
  }
}

export interface ExprOptions {
  /** Unit used when the text has none. Without it a unit is required. */
  readonly defaultUnit?: TimeUnit;
}

/** `"12 s"` → `{ value: 12, unit: "s" }`. */
export function parseDurationExpr(
  text: string,
  options: ExprOptions = {},
): ExprResult<DurationValue> {
  const r = run(text, (p) => {
    if (p.peek() === undefined) throw new ExprError({ code: "empty" }, 0);
    return { value: p.number(), unit: p.unit(options.defaultUnit) };
  });
  return r.ok ? { ok: true, value: Duration.parse(r.value) } : r;
}

/**
 * The checks the contract makes, as issues the modeller can act on, so the contract's own
 * wording ("Too small") never reaches a field.
 */
function checked(d: DistributionValue | LogNormalInput, at: number): DistributionValue {
  const fail = (issue: ExprIssue): never => {
    throw new ExprError(issue, at);
  };
  switch (d.kind) {
    case "uniform":
      if (!(d.min < d.max)) fail({ code: "uniform" });
      break;
    case "triangular":
      if (!(d.min < d.max)) fail({ code: "triMinMax" });
      if (!(d.min <= d.mode && d.mode <= d.max)) fail({ code: "triMode" });
      break;
    case "exponential":
      if (!(d.mean > 0)) fail({ code: "expMean" });
      break;
    case "lognormal":
      if ("mu" in d) {
        if (!(d.sigma > 0)) fail({ code: "lognormalLog" });
      } else if (!(d.mean > 0 && d.sd > 0)) fail({ code: "lognormal" });
      break;
    case "erlang":
      if (!(Number.isInteger(d.k) && d.k >= 1 && d.k <= MAX_ERLANG_PHASES))
        fail({ code: "erlangK", max: MAX_ERLANG_PHASES });
      if (!(d.mean > 0)) fail({ code: "erlangMean" });
      break;
    case "empirical":
      if (d.weights?.some((w) => !(w > 0))) fail({ code: "weights" });
      break;
  }
  const parsed = Distribution.safeParse(d);
  if (!parsed.success) return fail({ code: "lognormalLog" });
  return parsed.data;
}

type LogNormalInput = { kind: "lognormal"; mu: number; sigma: number; unit: TimeUnit };

/** `"triangular(2, 3, 5) min"` → a typed, validated distribution. */
export function parseDistributionExpr(
  text: string,
  options: ExprOptions = {},
): ExprResult<DistributionValue> {
  return run(text, (p): DistributionValue => {
    const head = p.peek();
    if (head === undefined) throw new ExprError({ code: "empty" }, 0);
    if (head.kind === "num") {
      const value = p.number();
      return checked({ kind: "constant", value, unit: p.unit(options.defaultUnit) }, head.at);
    }
    if (head.kind !== "ident") throw new ExprError({ code: "expectForm" }, head.at);
    p.next();
    const name = head.value;
    if (!(DISTRIBUTION_FUNCTIONS as readonly string[]).includes(name)) {
      const near = closest(name, DISTRIBUTION_FUNCTIONS);
      throw new ExprError(
        near
          ? { code: "unknownNear", name: head.raw, near }
          : {
              code: "unknown",
              name: head.raw,
              examples: Object.values(SIGNATURE).slice(0, 4).join(", "),
            },
        head.at,
      );
    }
    const fn = name as (typeof DISTRIBUTION_FUNCTIONS)[number];
    if (!p.punct("(")) throw new ExprError({ code: "expectParen", name: head.raw }, p.offset());
    const argsAt = p.offset();
    const values: number[] = [];
    const weights: number[] = [];
    if (!p.punct(")")) {
      do {
        if (values.length >= MAX_ARGS)
          throw new ExprError({ code: "tooMany", max: MAX_ARGS }, p.offset());
        values.push(p.number(fn === "lognormal_log" && values.length === 0));
        if (fn === "empirical" && p.punct(":")) weights.push(p.number());
      } while (p.punct(","));
      if (!p.punct(")")) {
        const t = p.peek();
        throw t === undefined
          ? new ExprError({ code: "missingClose" }, text.length)
          : new ExprError({ code: "notNumber", text: t.raw }, t.at);
      }
    }
    const unit = p.unit(options.defaultUnit);
    const arity = (n: number, atLeast = false) => {
      if (atLeast ? values.length < n : values.length !== n) {
        const detail = { signature: SIGNATURE[fn], count: n, got: values.length };
        throw new ExprError(
          atLeast ? { code: "arityAtLeast", ...detail } : { code: "arity", ...detail },
          argsAt,
        );
      }
    };
    const [a = 0, b = 0, c = 0] = values;
    switch (fn) {
      case "constant":
        arity(1);
        return checked({ kind: "constant", value: a, unit }, argsAt);
      case "uniform":
        arity(2);
        return checked({ kind: "uniform", min: a, max: b, unit }, argsAt);
      case "exponential":
        arity(1);
        return checked({ kind: "exponential", mean: a, unit }, argsAt);
      case "lognormal":
        arity(2);
        return checked({ kind: "lognormal", mean: a, sd: b, unit }, argsAt);
      case "lognormal_log":
        arity(2);
        return checked({ kind: "lognormal", mu: a, sigma: b, unit }, argsAt);
      case "erlang":
        arity(2);
        return checked({ kind: "erlang", k: a, mean: b, unit }, argsAt);
      case "triangular": {
        arity(3);
        // Prefer (min, mode, max); fall back to (min, max, mode) when only that reading is valid.
        const [min, mode, max] =
          a <= b && b <= c ? [a, b, c] : a <= c && c <= b ? [a, c, b] : [a, b, c];
        return checked({ kind: "triangular", min, mode, max, unit }, argsAt);
      }
      case "empirical":
        arity(1, true);
        if (weights.length !== 0 && weights.length !== values.length)
          throw new ExprError({ code: "weights" }, argsAt);
        return checked(
          { kind: "empirical", values, unit, ...(weights.length ? { weights } : {}) },
          argsAt,
        );
    }
  });
}

export function formatDuration(d: DurationValue): string {
  return `${d.value} ${d.unit}`;
}

export interface FormatOptions {
  /** Write the unit after the expression (default). A field with its own unit select omits it. */
  readonly unit?: boolean;
  /** Significant digits, to hide binary noise from a unit conversion. Exact when omitted. */
  readonly precision?: number;
}

/** Inverse of `parseDistributionExpr`: `parse(format(d))` equals `d` at full precision. */
export function formatDistribution(d: DistributionValue, options: FormatOptions = {}): string {
  const n = (x: number) =>
    String(options.precision === undefined ? x : Number(x.toPrecision(options.precision)));
  const body = (() => {
    switch (d.kind) {
      case "constant":
        return n(d.value);
      case "uniform":
        return `uniform(${n(d.min)}, ${n(d.max)})`;
      case "triangular":
        return `triangular(${n(d.min)}, ${n(d.mode)}, ${n(d.max)})`;
      case "exponential":
        return `exponential(${n(d.mean)})`;
      case "lognormal":
        return `lognormal(${n(d.mean)}, ${n(d.sd)})`;
      case "erlang":
        return `erlang(${d.k}, ${n(d.mean)})`;
      case "empirical": {
        const w = d.weights;
        const args = d.values.map((v, i) => (w ? `${n(v)}:${n(w[i] ?? 1)}` : n(v)));
        return `empirical(${args.join(", ")})`;
      }
    }
  })();
  return options.unit === false ? body : `${body} ${d.unit}`;
}

/** The distribution's mean, in its own unit (an empirical one weighted by its weights). */
export function distributionMean(d: DistributionValue): number {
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
}

/** Completion candidates for the identifier being typed at the end of `text`. */
export function completeExpression(text: string): readonly string[] {
  const m = /([A-Za-z_]*)$/.exec(text);
  const prefix = (m?.[1] ?? "").toLowerCase();
  const insideCall = /\)\s*[A-Za-z_]*$/.test(text) || /\d\s+[A-Za-z_]*$/.test(text);
  const pool = insideCall ? ["ms", "s", "min", "h"] : [...DISTRIBUTION_FUNCTIONS];
  return pool.filter((c) => c.startsWith(prefix));
}

/** What a condition compares: the agent's own variable, or something about its neighbours. */
export type ConditionQuantity =
  | { readonly kind: "variable"; readonly name: string }
  | {
      readonly kind: "neighbors";
      readonly state?: string | undefined;
      readonly measure: "count" | "fraction";
    }
  | { readonly kind: "similarNeighbors"; readonly variable: string };

export interface ConditionComparison {
  readonly quantity: ConditionQuantity;
  readonly op: CompareOp;
  readonly value: number;
}

const QUANTITY_FUNCTIONS = ["neighbors", "neighbor_share", "similar"] as const;
const NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

function quantity(p: Parser): ConditionQuantity {
  const head = p.next();
  if (head === undefined || head.kind !== "ident")
    throw new ExprError({ code: "expectQuantity" }, head?.at ?? p.offset());
  const name = (): string => {
    const t = p.peek();
    if (t?.kind !== "ident" || !NAME.test(t.raw))
      throw new ExprError({ code: "expectQuantity" }, p.offset());
    p.next();
    return t.raw;
  };
  const close = () => {
    if (!p.punct(")")) throw new ExprError({ code: "missingClose" }, p.offset());
  };
  const call = p.peek();
  if (!(call?.kind === "punct" && call.value === "(")) {
    if (!NAME.test(head.raw)) throw new ExprError({ code: "expectQuantity" }, head.at);
    return { kind: "variable", name: head.raw };
  }
  p.next();
  switch (head.value) {
    case "neighbors":
    case "neighbor_share": {
      const measure = head.value === "neighbors" ? "count" : "fraction";
      if (p.punct(")")) return { kind: "neighbors", measure };
      const state = name();
      close();
      return { kind: "neighbors", state, measure };
    }
    case "similar": {
      const variable = name();
      close();
      return { kind: "similarNeighbors", variable };
    }
    default: {
      const near = closest(head.value, QUANTITY_FUNCTIONS) ?? null;
      throw new ExprError({ code: "unknownQuantity", name: head.raw, near }, head.at);
    }
  }
}

/** `"infected > 0 and neighbors(Sick) >= 2"` → comparisons that must all hold. */
export function parseConditionExpr(text: string): ExprResult<readonly ConditionComparison[]> {
  return run(text, (p) => {
    if (p.peek() === undefined) throw new ExprError({ code: "emptyCondition" }, 0);
    const comparison = (): ConditionComparison => {
      const q = quantity(p);
      const op = p.next();
      if (op?.kind !== "op")
        throw new ExprError(
          { code: "expectComparison", head: text.slice(0, op?.at ?? text.length).trim() },
          op?.at ?? text.length,
        );
      return { quantity: q, op: op.value, value: p.number(true) };
    };
    const isAnd = () => {
      const t = p.peek();
      return t?.kind === "ident" && t.value === "and";
    };
    const all = [comparison()];
    while (isAnd()) {
      p.next();
      all.push(comparison());
    }
    return all;
  });
}

function formatQuantity(q: ConditionQuantity): string {
  switch (q.kind) {
    case "variable":
      return q.name;
    case "neighbors":
      return `${q.measure === "count" ? "neighbors" : "neighbor_share"}(${q.state ?? ""})`;
    case "similarNeighbors":
      return `similar(${q.variable})`;
  }
}

/** The text form `parseConditionExpr` reads back. */
export function formatCondition(all: readonly ConditionComparison[]): string {
  return all.map((c) => `${formatQuantity(c.quantity)} ${c.op} ${c.value}`).join(" and ");
}
