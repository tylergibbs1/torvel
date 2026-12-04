import { MAX_ERLANG_PHASES } from "@torvel/contracts";
import { t } from "../locales/t.ts";
/**
 * Distribution expressions as modellers type them: `triangular(2, 3, 5)`,
 * `exponential(0.5)`, `uniform(1, 4)`, `constant(8)` or a bare number, `empirical(1, 2, 3)`,
 * `lognormal(mean, sd)`, `lognormal_log(mu, sigma)` (log-space, stored as mean and sd),
 * `erlang(k, mean)`. Parameters are in the field's unit (chosen separately). This mirrors the shape of
 * `@torvel/contracts` Distribution so the integration step can swap types 1:1.
 */

export type TimeUnit = "ms" | "s" | "min" | "h";
export const TIME_UNITS: readonly TimeUnit[] = ["ms", "s", "min", "h"];
export const SECONDS_PER_UNIT: Readonly<Record<TimeUnit, number>> = {
  ms: 0.001,
  s: 1,
  min: 60,
  h: 3600,
};

export type Distribution =
  | { kind: "constant"; value: number; unit: TimeUnit }
  | { kind: "uniform"; min: number; max: number; unit: TimeUnit }
  | { kind: "triangular"; min: number; mode: number; max: number; unit: TimeUnit }
  | { kind: "exponential"; mean: number; unit: TimeUnit }
  | { kind: "lognormal"; mean: number; sd: number; unit: TimeUnit }
  | { kind: "erlang"; k: number; mean: number; unit: TimeUnit }
  | { kind: "empirical"; values: readonly number[]; unit: TimeUnit };

export type DistributionKind = Distribution["kind"];

export interface ParseError {
  message: string;
  /** Character offset the message refers to, for caret placement/underline. */
  at: number;
}

export type ParseResult = { ok: true; value: Distribution } | { ok: false; error: ParseError };

/** Function names as typed; `lognormal_log` is another spelling of a lognormal. */
type FunctionName = DistributionKind | "lognormal_log";

const ARITY: Record<FunctionName, { min: number; max: number; signature: string }> = {
  constant: { min: 1, max: 1, signature: "constant(value)" },
  uniform: { min: 2, max: 2, signature: "uniform(min, max)" },
  triangular: { min: 3, max: 3, signature: "triangular(min, mode, max)" },
  exponential: { min: 1, max: 1, signature: "exponential(mean)" },
  lognormal: { min: 2, max: 2, signature: "lognormal(mean, sd)" },
  lognormal_log: { min: 2, max: 2, signature: "lognormal_log(mu, sigma)" },
  erlang: { min: 2, max: 2, signature: "erlang(k, mean)" },
  empirical: { min: 1, max: 1000, signature: "empirical(v1, v2, …)" },
};

export const DISTRIBUTION_SIGNATURES = Object.values(ARITY).map((a) => a.signature);

function isFunctionName(name: string): name is FunctionName {
  return Object.hasOwn(ARITY, name);
}

const fail = (message: string, at: number): ParseResult => ({ ok: false, error: { message, at } });

export function parseDistribution(text: string, unit: TimeUnit): ParseResult {
  const src = text.trim();
  const offset = text.indexOf(src);
  if (src === "") return fail(t("dist.empty"), 0);

  const bare = Number(src);
  if (/^[0-9.eE+-]+$/.test(src) && Number.isFinite(bare)) {
    if (bare < 0) return fail(t("dist.negative"), offset);
    return { ok: true, value: { kind: "constant", value: bare, unit } };
  }

  const match = /^([A-Za-z_]+)\s*\((.*)\)$/s.exec(src);
  if (!match) {
    const name = /^[A-Za-z_]+/.exec(src)?.[0];
    if (name && !src.includes("("))
      return fail(t("dist.expectParen", { name }), offset + name.length);
    if (name && !src.endsWith(")")) return fail(t("dist.missingClose"), offset + src.length);
    return fail(t("dist.expectForm"), offset);
  }
  const name = (match[1] ?? "").toLowerCase();
  const argsText = match[2] ?? "";
  if (!isFunctionName(name)) {
    return fail(
      t("dist.unknown", {
        name: match[1] ?? "",
        examples: DISTRIBUTION_SIGNATURES.slice(0, 4).join(", "),
      }),
      offset,
    );
  }

  const argsStart = offset + src.indexOf("(") + 1;
  const args: number[] = [];
  let cursor = argsStart;
  const parts = argsText.trim() === "" ? [] : argsText.split(",");
  for (const raw of parts) {
    const value = Number(raw.trim());
    const at = cursor + (raw.length - raw.trimStart().length);
    if (raw.trim() === "" || !Number.isFinite(value))
      return fail(t("dist.notNumber", { text: raw.trim() }), at);
    // lognormal_log's mu is a logarithm and may be negative.
    if (value < 0 && !(name === "lognormal_log" && args.length === 0))
      return fail(t("dist.negative"), at);
    args.push(value);
    cursor += raw.length + 1;
  }

  const arity = ARITY[name];
  if (args.length < arity.min || args.length > arity.max) {
    return fail(
      t(arity.min === arity.max ? "dist.arity" : "dist.arityAtLeast", {
        signature: arity.signature,
        count: arity.min,
        got: args.length,
      }),
      argsStart,
    );
  }

  const [a = 0, b = 0, c = 0] = args;
  switch (name) {
    case "constant":
      return { ok: true, value: { kind: "constant", value: a, unit } };
    case "exponential":
      if (a <= 0) return fail(t("dist.expMean"), argsStart);
      return { ok: true, value: { kind: "exponential", mean: a, unit } };
    case "lognormal":
      if (!(a > 0 && b > 0)) return fail(t("dist.lognormal"), argsStart);
      return { ok: true, value: { kind: "lognormal", mean: a, sd: b, unit } };
    case "lognormal_log": {
      if (!(b > 0)) return fail(t("dist.lognormalLog"), argsStart);
      const mean = Math.exp(a + (b * b) / 2);
      const sd = mean * Math.sqrt(Math.expm1(b * b));
      if (!Number.isFinite(sd)) return fail(t("dist.lognormalLog"), argsStart);
      return { ok: true, value: { kind: "lognormal", mean, sd, unit } };
    }
    case "erlang":
      if (!(Number.isInteger(a) && a >= 1 && a <= MAX_ERLANG_PHASES))
        return fail(t("dist.erlangK", { max: MAX_ERLANG_PHASES }), argsStart);
      if (!(b > 0)) return fail(t("dist.erlangMean"), argsStart);
      return { ok: true, value: { kind: "erlang", k: a, mean: b, unit } };
    case "uniform":
      if (!(a < b)) return fail(t("dist.uniform"), argsStart);
      return { ok: true, value: { kind: "uniform", min: a, max: b, unit } };
    case "triangular":
      if (!(a < c)) return fail(t("dist.triMinMax"), argsStart);
      if (!(a <= b && b <= c)) return fail(t("dist.triMode"), argsStart);
      return { ok: true, value: { kind: "triangular", min: a, mode: b, max: c, unit } };
    case "empirical":
      return { ok: true, value: { kind: "empirical", values: args, unit } };
  }
}

const n = (x: number) => String(Number(x.toPrecision(10)));

export function formatDistribution(d: Distribution): string {
  switch (d.kind) {
    case "constant":
      return n(d.value);
    case "exponential":
      return `exponential(${n(d.mean)})`;
    case "lognormal":
      return `lognormal(${n(d.mean)}, ${n(d.sd)})`;
    case "erlang":
      return `erlang(${d.k}, ${n(d.mean)})`;
    case "uniform":
      return `uniform(${n(d.min)}, ${n(d.max)})`;
    case "triangular":
      return `triangular(${n(d.min)}, ${n(d.mode)}, ${n(d.max)})`;
    case "empirical":
      return `empirical(${d.values.map(n).join(", ")})`;
  }
}

/** Mean of the distribution in seconds. */
export function meanSeconds(d: Distribution): number {
  const k = SECONDS_PER_UNIT[d.unit];
  switch (d.kind) {
    case "constant":
      return d.value * k;
    case "exponential":
    case "lognormal":
    case "erlang":
      return d.mean * k;
    case "uniform":
      return ((d.min + d.max) / 2) * k;
    case "triangular":
      return ((d.min + d.mode + d.max) / 3) * k;
    case "empirical":
      return (d.values.reduce((s, v) => s + v, 0) / d.values.length) * k;
  }
}

/** Draws a sample in seconds from `u01`, a source of uniforms in [0, 1). */
export function sampleSeconds(d: Distribution, u01: () => number): number {
  const k = SECONDS_PER_UNIT[d.unit];
  switch (d.kind) {
    case "constant":
      return d.value * k;
    case "exponential":
      return -Math.log(1 - u01()) * d.mean * k;
    case "lognormal": {
      const variance = Math.log1p((d.sd / d.mean) ** 2);
      // Box–Muller: this preview sampler is not the engine's (AS241 inversion).
      const z = Math.sqrt(-2 * Math.log(1 - u01())) * Math.cos(2 * Math.PI * u01());
      return Math.exp(Math.log(d.mean) - variance / 2 + Math.sqrt(variance) * z) * k;
    }
    case "erlang": {
      let sumLog = 0;
      for (let i = 0; i < d.k; i++) sumLog += Math.log(1 - u01());
      return (-d.mean / d.k) * sumLog * k;
    }
    case "uniform":
      return (d.min + (d.max - d.min) * u01()) * k;
    case "triangular": {
      const { min, mode, max } = d;
      const u = u01();
      const f = (mode - min) / (max - min);
      const x =
        u < f
          ? min + Math.sqrt(u * (max - min) * (mode - min))
          : max - Math.sqrt((1 - u) * (max - min) * (max - mode));
      return x * k;
    }
    case "empirical":
      return (d.values[Math.floor(u01() * d.values.length)] ?? 0) * k;
  }
}

/** Re-expresses a distribution in another unit, keeping its physical meaning. */
export function convertDistribution(d: Distribution, unit: TimeUnit): Distribution {
  const f = SECONDS_PER_UNIT[d.unit] / SECONDS_PER_UNIT[unit];
  const c = (x: number) => Number((x * f).toPrecision(10));
  switch (d.kind) {
    case "constant":
      return { kind: "constant", value: c(d.value), unit };
    case "exponential":
      return { kind: "exponential", mean: c(d.mean), unit };
    case "lognormal":
      return { kind: "lognormal", mean: c(d.mean), sd: c(d.sd), unit };
    case "erlang":
      return { kind: "erlang", k: d.k, mean: c(d.mean), unit };
    case "uniform":
      return { kind: "uniform", min: c(d.min), max: c(d.max), unit };
    case "triangular":
      return { kind: "triangular", min: c(d.min), mode: c(d.mode), max: c(d.max), unit };
    case "empirical":
      return { kind: "empirical", values: d.values.map(c), unit };
  }
}
