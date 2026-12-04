import {
  Distribution,
  type Distribution as DistributionValue,
  Duration,
  type Duration as DurationValue,
  type TimeUnit,
} from "@torvel/contracts";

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
 */

export type ExprResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string; readonly offset: number };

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

type Token =
  | { kind: "num"; value: number; at: number }
  | { kind: "ident"; value: string; at: number }
  | { kind: "punct"; value: "(" | ")" | "," | ":"; at: number };

class ExprError extends Error {
  readonly offset: number;
  constructor(message: string, offset: number) {
    super(message);
    this.offset = offset;
  }
}

function tokenize(text: string): Token[] {
  if (text.length > MAX_LENGTH) throw new ExprError(`Expression longer than ${MAX_LENGTH}`, 0);
  const tokens: Token[] = [];
  const re = /\s*(?:(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\.\d+)|([A-Za-z_][A-Za-z_]*)|([(),:]))/y;
  let at = 0;
  while (at < text.length) {
    if (/^\s*$/.test(text.slice(at))) break;
    re.lastIndex = at;
    const m = re.exec(text);
    if (!m) throw new ExprError(`Unexpected character "${text.slice(at).trim()[0]}"`, at);
    const start = at + (m[0].length - m[0].trimStart().length);
    if (m[1] !== undefined) tokens.push({ kind: "num", value: Number(m[1]), at: start });
    else if (m[2] !== undefined)
      tokens.push({ kind: "ident", value: m[2].toLowerCase(), at: start });
    else tokens.push({ kind: "punct", value: m[3] as "(" | ")" | "," | ":", at: start });
    at = re.lastIndex;
  }
  return tokens;
}

class Parser {
  private i = 0;
  private readonly tokens: readonly Token[];
  private readonly end: number;
  constructor(tokens: readonly Token[], end: number) {
    this.tokens = tokens;
    this.end = end;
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
    const t = this.next();
    if (t?.kind !== "num") throw new ExprError("Expected a number", t?.at ?? this.end);
    if (!signed && t.value < 0) {
      throw new ExprError('Unexpected character "-"', t.at);
    }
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
  expect(p: "(" | ")"): void {
    if (!this.punct(p)) throw new ExprError(`Expected "${p}"`, this.offset());
  }
  unit(defaultUnit: TimeUnit | undefined): TimeUnit {
    const t = this.peek();
    if (t === undefined) {
      if (defaultUnit) return defaultUnit;
      throw new ExprError("Add a time unit (ms, s, min, h)", this.end);
    }
    if (t.kind !== "ident") throw new ExprError("Expected a time unit", t.at);
    const unit = UNIT_ALIASES[t.value];
    if (!unit) throw new ExprError(`Unknown time unit "${t.value}" (use ms, s, min, h)`, t.at);
    this.i++;
    return unit;
  }
  done(): void {
    const t = this.peek();
    if (t) throw new ExprError("Unexpected text after the expression", t.at);
  }
}

function run<T>(text: string, f: (p: Parser) => T): ExprResult<T> {
  try {
    const p = new Parser(tokenize(text), text.length);
    const value = f(p);
    p.done();
    return { ok: true, value };
  } catch (err) {
    if (err instanceof ExprError) return { ok: false, message: err.message, offset: err.offset };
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
  const r = run(text, (p) => ({ value: p.number(), unit: p.unit(options.defaultUnit) }));
  if (!r.ok) return r;
  const parsed = Duration.safeParse(r.value);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid duration", offset: 0 };
}

/** `"triangular(2, 3, 5) min"` → a typed, validated distribution. */
export function parseDistributionExpr(
  text: string,
  options: ExprOptions = {},
): ExprResult<DistributionValue> {
  const r = run(text, (p): unknown => {
    const head = p.peek();
    if (head?.kind === "num") {
      return { kind: "constant", value: p.number(), unit: p.unit(options.defaultUnit) };
    }
    if (head?.kind !== "ident")
      throw new ExprError("Expected a number or a distribution", p.offset());
    p.next();
    const name = head.value;
    if (!(DISTRIBUTION_FUNCTIONS as readonly string[]).includes(name)) {
      throw new ExprError(
        `Unknown distribution "${name}" (use ${DISTRIBUTION_FUNCTIONS.join(", ")})`,
        head.at,
      );
    }
    p.expect("(");
    const values: number[] = [];
    const weights: number[] = [];
    do {
      if (values.length >= MAX_ARGS) throw new ExprError(`At most ${MAX_ARGS} values`, p.offset());
      values.push(p.number(name === "lognormal_log" && values.length === 0));
      if (name === "empirical" && p.punct(":")) weights.push(p.number());
    } while (p.punct(","));
    p.expect(")");
    const unit = p.unit(options.defaultUnit);
    const arity = (n: number) => {
      if (values.length !== n) {
        throw new ExprError(`${name} takes ${n} argument${n === 1 ? "" : "s"}`, head.at);
      }
    };
    switch (name) {
      case "constant":
        arity(1);
        return { kind: "constant", value: values[0], unit };
      case "uniform":
        arity(2);
        return { kind: "uniform", min: values[0], max: values[1], unit };
      case "exponential":
        arity(1);
        return { kind: "exponential", mean: values[0], unit };
      case "lognormal":
        arity(2);
        return { kind: "lognormal", mean: values[0], sd: values[1], unit };
      case "lognormal_log":
        arity(2);
        return { kind: "lognormal", mu: values[0], sigma: values[1], unit };
      case "erlang":
        arity(2);
        return { kind: "erlang", k: values[0], mean: values[1], unit };
      case "triangular": {
        arity(3);
        const [a = 0, b = 0, c = 0] = values;
        // Prefer (min, mode, max); fall back to AnyLogic's (min, max, mode).
        const [min, mode, max] =
          a <= b && b <= c ? [a, b, c] : a <= c && c <= b ? [a, c, b] : [a, b, c];
        return { kind: "triangular", min, mode, max, unit };
      }
      default: {
        if (weights.length !== 0 && weights.length !== values.length) {
          throw new ExprError("Give a weight for every value or for none", head.at);
        }
        return { kind: "empirical", values, unit, ...(weights.length ? { weights } : {}) };
      }
    }
  });
  if (!r.ok) return r;
  const parsed = Distribution.safeParse(r.value);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid distribution", offset: 0 };
}

export function formatDuration(d: DurationValue): string {
  return `${d.value} ${d.unit}`;
}

/** Inverse of `parseDistributionExpr`: `parse(format(d))` equals `d`. */
export function formatDistribution(d: DistributionValue): string {
  switch (d.kind) {
    case "constant":
      return `${d.value} ${d.unit}`;
    case "uniform":
      return `uniform(${d.min}, ${d.max}) ${d.unit}`;
    case "triangular":
      return `triangular(${d.min}, ${d.mode}, ${d.max}) ${d.unit}`;
    case "exponential":
      return `exponential(${d.mean}) ${d.unit}`;
    case "lognormal":
      return `lognormal(${d.mean}, ${d.sd}) ${d.unit}`;
    case "erlang":
      return `erlang(${d.k}, ${d.mean}) ${d.unit}`;
    case "empirical": {
      const w = d.weights;
      const args = d.values.map((v, i) => (w ? `${v}:${w[i]}` : `${v}`));
      return `empirical(${args.join(", ")}) ${d.unit}`;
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
