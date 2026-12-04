import type { Distribution, TimeUnit, Timing } from "@torvel/contracts";
import {
  type ConditionComparison,
  distributionMean,
  type ExprIssueText,
  exprMessage,
  formatCondition,
  formatDistribution as formatExpression,
  formatTiming as formatTimingText,
  parseConditionExpr,
  parseDistributionExpr,
  parseTimingExpr,
} from "@torvel/model";
import { t } from "../locales/t.ts";

/**
 * Distribution fields as modellers type them: `triangular(2, 3, 5)`, `exponential(0.5)`, a bare
 * number, with the unit chosen separately. The language and its one parser live in
 * `@torvel/model` (also used by the CLI and MCP); this module only words its issues from the
 * message catalogue and adds the editor's previews.
 */
export type { Distribution, TimeUnit, Timing };
export type DistributionKind = Distribution["kind"];

export const TIME_UNITS: readonly TimeUnit[] = ["ms", "s", "min", "h"];
export const SECONDS_PER_UNIT: Readonly<Record<TimeUnit, number>> = {
  ms: 0.001,
  s: 1,
  min: 60,
  h: 3600,
};

export interface ReadError {
  message: string;
  /** Character offset the message refers to, for caret placement/underline. */
  at: number;
}

export type ReadResult<V = Distribution> = { ok: true; value: V } | { ok: false; error: ReadError };

/** The parser's issues in the catalogue's words. */
const ISSUE_TEXT: ExprIssueText = {
  empty: () => t("dist.empty"),
  tooLong: (i) => t("dist.tooLong", { max: i.max }),
  unexpectedChar: (i) => t("dist.unexpectedChar", { char: i.char }),
  expectForm: () => t("dist.expectForm"),
  expectParen: (i) => t("dist.expectParen", { name: i.name }),
  missingClose: () => t("dist.missingClose"),
  notNumber: (i) => t("dist.notNumber", { text: i.text }),
  negative: () => t("dist.negative"),
  unknown: (i) => t("dist.unknown", { name: i.name, examples: i.examples }),
  unknownNear: (i) => t("dist.unknownNear", { name: i.name, near: i.near }),
  trailing: (i) => t("dist.trailing", { head: i.head }),
  arity: (i) => t("dist.arity", { signature: i.signature, count: i.count, got: i.got }),
  arityAtLeast: (i) =>
    t("dist.arityAtLeast", { signature: i.signature, count: i.count, got: i.got }),
  tooMany: (i) => t("dist.tooMany", { max: i.max }),
  weights: () => t("dist.weights"),
  needUnit: () => t("dist.needUnit"),
  unknownUnit: (i) => t("dist.unknownUnit", { unit: i.unit }),
  expMean: () => t("dist.expMean"),
  lognormal: () => t("dist.lognormal"),
  lognormalLog: () => t("dist.lognormalLog"),
  erlangK: (i) => t("dist.erlangK", { max: i.max }),
  erlangMean: () => t("dist.erlangMean"),
  uniform: () => t("dist.uniform"),
  triMinMax: () => t("dist.triMinMax"),
  triMode: () => t("dist.triMode"),
  emptyCondition: () => t("dist.emptyCondition"),
  expectQuantity: () => t("dist.expectQuantity"),
  unknownQuantity: (i) =>
    i.near === null
      ? t("dist.unknownQuantity", { name: i.name })
      : t("dist.unknownQuantityNear", { name: i.name, near: i.near }),
  expectComparison: (i) => t("dist.expectComparison", { head: i.head }),
};

/** Reads a field's text with the model's parser; a bare number or no unit takes `unit`. */
export function readDistribution(text: string, unit: TimeUnit): ReadResult {
  const r = parseDistributionExpr(text, { defaultUnit: unit });
  return r.ok
    ? { ok: true, value: r.value }
    : { ok: false, error: { message: exprMessage(r.issue, ISSUE_TEXT), at: r.offset } };
}

/**
 * Reads a Delay or Service time: a distribution, or an expression computed per entity
 * (`base_time * 2`, docs/expressions.md) in `unit`. Expressions are typed by validation.
 */
export function readTiming(text: string, unit: TimeUnit): ReadResult<Timing> {
  const r = parseTimingExpr(text, { defaultUnit: unit });
  return r.ok
    ? { ok: true, value: r.value }
    : { ok: false, error: { message: exprMessage(r.issue, ISSUE_TEXT), at: r.offset } };
}

/** The field's text for a time: a distribution as `formatDistribution`, an expression as typed. */
export function formatTiming(d: Timing): string {
  return formatTimingText(d, { unit: false, precision: 10 });
}

/** A time's mean in seconds; null for an expression, known only per entity. */
export function timingMeanSeconds(d: Timing): number | null {
  return d.kind === "expression" ? null : meanSeconds(d);
}

export type ConditionRead =
  | { ok: true; value: readonly ConditionComparison[] }
  | { ok: false; error: ReadError };

/** Reads a statechart condition (`infected > 0 and neighbors(Sick) >= 2`) with the model's parser. */
export function readCondition(text: string): ConditionRead {
  const r = parseConditionExpr(text);
  return r.ok
    ? { ok: true, value: r.value }
    : { ok: false, error: { message: exprMessage(r.issue, ISSUE_TEXT), at: r.offset } };
}

export { formatCondition };

/** The field's text for a distribution: the model's form without the unit, noise rounded away. */
export function formatDistribution(d: Distribution): string {
  return formatExpression(d, { unit: false, precision: 10 });
}

/** Mean of the distribution in seconds. */
export function meanSeconds(d: Distribution): number {
  return distributionMean(d) * SECONDS_PER_UNIT[d.unit];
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
    case "empirical": {
      const w = d.weights ?? d.values.map(() => 1);
      const pick = u01() * w.reduce((a, b) => a + b, 0);
      let below = 0;
      const i = w.findIndex((x) => {
        below += x;
        return pick < below;
      });
      return (d.values[i < 0 ? d.values.length - 1 : i] ?? 0) * k;
    }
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
      return { ...d, values: d.values.map(c), unit };
  }
}
