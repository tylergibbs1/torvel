import type { KpiDefinition, ObjectiveKpi } from "../data/types.ts";

/** Two-sided 95% Student t critical values by degrees of freedom (1…30), then normal. */
const T95 = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145,
  2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048,
  2.045, 2.042,
];

export function tCritical95(df: number): number {
  if (df < 1) return Number.NaN;
  return T95[df - 1] ?? (df <= 60 ? 2.0 : 1.96);
}

export interface Estimate {
  n: number;
  mean: number;
  sd: number;
  /** Half-width of the 95% CI; null when n < 2 (no interval is valid). */
  half: number | null;
}

export function estimate(values: readonly number[]): Estimate {
  const n = values.length;
  if (n === 0) return { n, mean: Number.NaN, sd: Number.NaN, half: null };
  const mean = values.reduce((s, v) => s + v, 0) / n;
  if (n < 2) return { n, mean, sd: Number.NaN, half: null };
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1);
  const sd = Math.sqrt(variance);
  return { n, mean, sd, half: (tCritical95(n - 1) * sd) / Math.sqrt(n) };
}

/** Paired differences candidate − baseline, replication by replication (same seeds). */
export function pairedDifference(
  candidate: readonly number[],
  baseline: readonly number[],
): Estimate {
  if (candidate.length !== baseline.length) {
    throw new Error(
      `paired comparison needs equal replication counts (${candidate.length} vs ${baseline.length})`,
    );
  }
  return estimate(candidate.map((v, i) => v - (baseline[i] ?? Number.NaN)));
}

/** Whether a CI excludes zero, i.e. the difference is distinguishable at 95%. */
export function significant(e: Estimate): boolean {
  return e.half !== null && Math.abs(e.mean) > e.half;
}

export type Verdict = "better" | "worse" | "unclear";

/**
 * Reads a paired difference against a declared objective: only an interval clear of zero
 * decides. It takes an `ObjectiveKpi`, so a KPI without an objective cannot get a verdict.
 */
export function verdict(d: Estimate, kpi: ObjectiveKpi): Verdict {
  if (!significant(d)) return "unclear";
  return (kpi.objective === "maximize" ? d.mean > 0 : d.mean < 0) ? "better" : "worse";
}

/** A candidate's paired difference as the results show it: judged for objectives, signed otherwise. */
export type Comparison =
  | { kind: "verdict"; difference: Estimate; verdict: Verdict }
  | { kind: "difference"; difference: Estimate };

export function compare(kpi: KpiDefinition, difference: Estimate): Comparison {
  return kpi.objective === null
    ? { kind: "difference", difference }
    : { kind: "verdict", difference, verdict: verdict(difference, kpi) };
}
