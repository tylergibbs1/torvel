import type { Estimate, PairedDifference, QuantileSet, ScenarioRef } from "@torvel/contracts";
import { studentTQuantile } from "./student-t.ts";

export const CONFIDENCE_LEVEL = 0.95;
export const QUANTILE_POINTS = [0, 0.1, 0.5, 0.9, 1] as const;
const INSUFFICIENT =
  "One observation: no sample variance, so no confidence interval. Run at least two replications.";

/** Mean, sample standard deviation and 95% Student-t interval of independent observations. */
export function estimate(values: readonly number[]): Estimate {
  const n = values.length;
  if (n === 0) return { kind: "empty", n: 0 };
  let sum = 0;
  for (const v of values) sum += v;
  const mean = sum / n;
  if (n === 1) return { kind: "insufficient", n: 1, mean, reason: INSUFFICIENT };
  let squares = 0;
  for (const v of values) squares += (v - mean) * (v - mean);
  const stdDev = Math.sqrt(squares / (n - 1));
  const halfWidth =
    (studentTQuantile(1 - (1 - CONFIDENCE_LEVEL) / 2, n - 1) * stdDev) / Math.sqrt(n);
  return {
    kind: "interval",
    n,
    mean,
    stdDev,
    ci: { level: CONFIDENCE_LEVEL, lower: mean - halfWidth, upper: mean + halfWidth, halfWidth },
  };
}

/**
 * Hyndman & Fan type 7 sample quantile (R and NumPy default): with sorted
 * values x and h = (n - 1)p, interpolate linearly between x[floor h] and x[ceil h].
 */
export function quantiles(
  values: readonly number[],
  points: readonly number[] = QUANTILE_POINTS,
): QuantileSet | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return {
    method: "hyndman-fan-7",
    sample: "replication values",
    points: points.map((p) => {
      const h = (sorted.length - 1) * p;
      const lo = Math.floor(h);
      const below = sorted[lo] as number;
      const above = sorted[Math.min(lo + 1, sorted.length - 1)] as number;
      return { p, value: below + (h - lo) * (above - below) };
    }),
  };
}

/**
 * Estimate of candidate minus baseline over the replications where both have
 * a value. Index i of both arrays is replication i, which shares its seed.
 */
export function pairedDifference(
  baseline: ScenarioRef,
  candidate: readonly (number | null)[],
  reference: readonly (number | null)[],
): PairedDifference {
  const diffs: number[] = [];
  const n = Math.min(candidate.length, reference.length);
  for (let i = 0; i < n; i++) {
    const c = candidate[i];
    const r = reference[i];
    if (typeof c === "number" && typeof r === "number") diffs.push(c - r);
  }
  return { baseline, pairs: diffs.length, estimate: estimate(diffs) };
}
