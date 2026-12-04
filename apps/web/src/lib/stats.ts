import type { ComparisonFamily } from "@torvel/contracts";
import { judgeFamily } from "@torvel/experiments/holm";
import { studentTQuantile } from "@torvel/experiments/student-t";
import { objectiveVerdict, type VerdictFor } from "@torvel/experiments/verdict";
import {
  type ExperimentResults,
  goalOf,
  type KpiDefinition,
  type ObjectiveKpi,
} from "../data/types.ts";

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

export type Verdict = "better" | "worse" | "unclear";

/** How one comparison was judged: within its Holm family, at confidence `level`. */
export interface Judgement {
  family: ComparisonFamily;
  adjustedP: number;
  /** Level of the interval Holm judged at; the interval excludes zero exactly when significant. */
  level: number;
  significant: boolean;
}

/**
 * A paired difference (candidate − baseline) as judged within its family. `half` is the interval
 * at `judged.level`, so a significant difference is the only kind whose interval clears zero.
 * `judged` and `half` are null below two pairs: such a comparison cannot be tested.
 */
export interface JudgedDifference {
  n: number;
  mean: number;
  half: number | null;
  judged: Judgement | null;
}

/**
 * A candidate's paired difference as the results show it: better or worse for a KPI with a goal
 * (see `goalOf`), signed otherwise.
 */
export type Comparison =
  | { kind: "verdict"; difference: JudgedDifference; verdict: Verdict }
  | { kind: "difference"; difference: JudgedDifference };

const series = (values: readonly number[]) => values.map((v) => (Number.isFinite(v) ? v : null));

/**
 * Judges every candidate's paired difference against the baseline on one KPI as one Holm family
 * (family-wise error ≤ 5%), in candidate order. This is the only way to get a `Comparison`: a
 * verdict cannot be made for one candidate without the others it was compared alongside.
 */
export function judgeKpi(
  kpi: KpiDefinition,
  baseline: readonly number[],
  candidates: readonly (readonly number[])[],
): Comparison[] {
  const judged = judgeFamily(
    series(baseline),
    candidates.map((values, i) => ({ arm: String(i), values: series(values) })),
  );
  return candidates.map((values, i) => {
    const test = judged.get(String(i)) ?? null;
    const raw = estimate(
      values.flatMap((v, r) => {
        const b = baseline[r];
        return Number.isFinite(v) && b !== undefined && Number.isFinite(b) ? [v - b] : [];
      }),
    );
    const difference: JudgedDifference =
      test === null
        ? { n: raw.n, mean: raw.mean, half: null, judged: null }
        : {
            n: test.n,
            mean: test.mean,
            half: test.interval.halfWidth,
            judged: {
              family: test.family,
              adjustedP: test.adjustedP,
              level: test.interval.level,
              significant: test.significant,
            },
          };
    const goal = goalOf(kpi);
    if (goal === null) return { kind: "difference", difference };
    const verdict: Verdict = !difference.judged?.significant
      ? "unclear"
      : (goal === "maximize" ? difference.mean > 0 : difference.mean < 0)
        ? "better"
        : "worse";
    return { kind: "verdict", difference, verdict };
  });
}

/** The experiment's verdict on its objective KPI, in the units the results view shows. */
export interface ObjectiveReading {
  kpi: ObjectiveKpi;
  verdict: VerdictFor<string>;
}

/**
 * Judges the first objective KPI with the engine's rule: only a comparison significant within
 * its Holm family, on the objective's side, makes a best observed candidate. Null when no KPI is
 * an objective. An infeasible scenario counts toward the family but is never named.
 */
export function objectiveReading(results: ExperimentResults): ObjectiveReading | null {
  const [base, ...candidates] = results.scenarios;
  const kpi = results.kpis.find((k): k is ObjectiveKpi => k.objective !== null);
  if (!base || !kpi) return null;
  return {
    kpi,
    verdict: objectiveVerdict(
      kpi.objective,
      series(base.values[kpi.key]),
      candidates.map((s) => ({
        arm: s.scenario,
        values: series(s.values[kpi.key]),
        comparable: s.feasibility !== "infeasible",
      })),
    ),
  };
}
