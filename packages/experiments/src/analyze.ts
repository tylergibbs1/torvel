import type {
  ArmResult,
  ExperimentResult,
  ExperimentStatus,
  MetricSummary,
  ReplicationRecord,
  RunStatus,
  WipBand,
} from "@unbuilt/contracts";
import { feasibility } from "./feasibility.ts";
import type { ExperimentPlan, PlannedArm } from "./plan.ts";
import { rank } from "./ranking.ts";
import { estimate, pairedDifference, quantiles } from "./stats/estimate.ts";

export const ASSUMPTIONS: ExperimentResult["assumptions"] = {
  intervals:
    "Each replication contributes one value per metric, measured over its observation window [warm-up, horizon). Means carry 95% Student-t confidence intervals, which assume independent replications and need at least two of them. A warm-up does not by itself guarantee steady state; check that the warm-up is long enough before treating results as steady-state estimates.",
  pairing:
    "Every arm runs the same seed list, so replication i of each arm uses the same seed (common random numbers). Differences against the baseline are taken per replication (candidate minus baseline) over replications where both have a value, and their interval is a Student-t interval on those paired differences. Shared seeds give each object and purpose the same random substream, but draws stay aligned only while the arms behave identically; once a change alters the event sequence the pairing is weaker and the interval wider, yet still valid because replications remain independent across seeds.",
  quantiles:
    "Quantiles are taken over the per-replication values of a metric (one value per replication, not per entity) with Hyndman & Fan type 7: sort the n values and interpolate linearly at position (n - 1)p, the R and NumPy default.",
  ranking:
    "Ranking orders arms by feasibility, then by objective means; the order names no winner. A candidate is the best observed on the first objective only when its paired difference against the baseline favours the objective with a 95% interval that excludes zero and no other such candidate is indistinguishable from it. A best observed candidate is not a proven global optimum.",
};

/** Builds the serializable result from the plan and the records indexed [arm][replication]. */
export function buildResult(
  plan: ExperimentPlan,
  records: readonly (readonly ReplicationRecord[])[],
): ExperimentResult {
  const { definition, metrics } = plan;
  const column = (recs: readonly ReplicationRecord[], key: string) =>
    plan.seeds.map((_, i) => {
      const r = recs[i];
      return r?.status === "completed" ? (r.values[key] ?? null) : null;
    });
  const baselineRecords = records[0] ?? [];
  const baselineHasData = baselineRecords.some((r) => r.status === "completed");

  const arms = plan.arms.map((arm, a): ArmResult => {
    const recs = records[a] ?? [];
    const completed = recs.filter((r) => r.status === "completed");
    const summaries = metrics.map(({ key }): MetricSummary => {
      const values = completed.map((r) => r.values[key] ?? null);
      const present = values.filter((v): v is number => v !== null);
      return {
        metric: key,
        missing: values.length - present.length,
        estimate: estimate(present),
        quantiles: quantiles(present),
        difference:
          arm.role === "baseline" || !baselineHasData
            ? null
            : pairedDifference("baseline", column(recs, key), column(baselineRecords, key)),
      };
    });
    const status = armStatus(arm, recs);
    return {
      id: arm.id,
      role: arm.role,
      label: arm.label,
      scenario: arm.scenario,
      patches: [...arm.patches],
      status,
      manifest: arm.plan.ok ? { ...arm.plan.manifest, status } : null,
      issues: [...(arm.plan.ok ? arm.plan.warnings : arm.plan.issues)],
      replications: [...recs],
      summaries,
      feasibility: feasibility(definition.constraints, summaries),
      wipSeries: wipBand(plan, completed),
    };
  });

  return {
    resultVersion: 1,
    status: experimentStatus(arms),
    definition,
    seeds: [...plan.seeds],
    metrics: metrics.map((m) => ({ key: m.key, ref: m.ref })),
    assumptions: ASSUMPTIONS,
    arms,
    ranking: rank(definition.objectives, arms),
  };
}

/** Per-bucket mean WIP across the arm's completed replications, or null when not requested. */
function wipBand(
  plan: ExperimentPlan,
  completed: readonly Extract<ReplicationRecord, { status: "completed" }>[],
): WipBand | null {
  if (plan.wipBuckets === null) return null;
  const buckets = plan.wipBuckets;
  return {
    startSeconds: plan.warmup / 1000,
    bucketSeconds: (plan.horizon - plan.warmup) / buckets / 1000,
    points: Array.from({ length: buckets }, (_, i) =>
      estimate(completed.flatMap((r) => (r.wip?.[i] === undefined ? [] : [r.wip[i]]))),
    ),
  };
}

function armStatus(arm: PlannedArm, recs: readonly ReplicationRecord[]): RunStatus {
  if (!arm.plan.ok || recs.some((r) => r.status === "failed")) return "failed";
  if (recs.some((r) => r.status === "cancelled")) return "cancelled";
  return "completed";
}

function experimentStatus(arms: readonly ArmResult[]): ExperimentStatus {
  if (arms.some((a) => a.replications.some((r) => r.status === "cancelled"))) return "cancelled";
  return arms.every((a) => a.status === "completed") ? "completed" : "completedWithErrors";
}
