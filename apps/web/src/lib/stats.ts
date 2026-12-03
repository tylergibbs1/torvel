import { studentTQuantile } from "@unbuilt/experiments/student-t";
import { objectiveVerdict, type VerdictFor } from "@unbuilt/experiments/verdict";
import type { ExperimentResults, KpiDefinition, ObjectiveKpi } from "../data/types.ts";

/** Two-sided 95% Student t critical value; the same quantile the experiment engine uses. */
export function tCritical95(df: number): number {
  return df < 1 ? Number.NaN : studentTQuantile(0.975, df);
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

/** The experiment's verdict on its objective KPI, in the units the results view shows. */
export interface ObjectiveReading {
  kpi: ObjectiveKpi;
  verdict: VerdictFor<string>;
}

/**
 * Judges the first objective KPI with the engine's rule: only a paired 95% interval clear of zero
 * on the objective's side makes a best observed candidate. Null when no KPI is an objective.
 */
export function objectiveReading(results: ExperimentResults): ObjectiveReading | null {
  const [base, ...candidates] = results.scenarios;
  const kpi = results.kpis.find((k): k is ObjectiveKpi => k.objective !== null);
  if (!base || !kpi) return null;
  const series = (values: readonly number[]) => values.map((v) => (Number.isFinite(v) ? v : null));
  return {
    kpi,
    verdict: objectiveVerdict(
      kpi.objective,
      series(base.values[kpi.key]),
      candidates.map((s) => ({ arm: s.scenario, values: series(s.values[kpi.key]) })),
    ),
  };
}
