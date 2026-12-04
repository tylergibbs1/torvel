import type {
  AdjustedTest,
  ArmResult,
  ExperimentResult,
  ExperimentResultV1,
  ExperimentStatus,
  MetricSummary,
  ReplicationRecord,
  RunStatus,
  WipBand,
} from "@torvel/contracts";
import { feasibility } from "./feasibility.ts";
import type { ExperimentPlan, PlannedArm } from "./plan.ts";
import { familyArms, rank } from "./ranking.ts";
import { estimate, pairedDifference, quantiles } from "./stats/estimate.ts";
import { judgeFamily } from "./stats/holm.ts";

export const ASSUMPTIONS: ExperimentResult["assumptions"] = {
  intervals:
    "Each replication contributes one value per metric, measured over its observation window [warm-up, horizon). Means carry 95% Student-t confidence intervals, which assume independent replications and need at least two of them. A warm-up does not by itself guarantee steady state; check that the warm-up is long enough before treating results as steady-state estimates.",
  pairing:
    "Every arm runs the same seed list, so replication i of each arm uses the same seed (common random numbers). Differences against the baseline are taken per replication (candidate minus baseline) over replications where both have a value, and their interval is a Student-t interval on those paired differences. Shared seeds give each object and purpose the same random substream, but draws stay aligned only while the arms behave identically; once a change alters the event sequence the pairing is weaker and the interval wider, yet still valid because replications remain independent across seeds.",
  quantiles:
    "Quantiles are taken over the per-replication values of a metric (one value per replication, not per entity) with Hyndman & Fan type 7: sort the n values and interpolate linearly at position (n - 1)p, the R and NumPy default.",
  comparisons:
    "Each metric's candidate-minus-baseline comparisons form one family: every candidate that did not fail and has at least two paired replications. A comparison is significant when its Holm step-down adjusted p-value (two-sided paired Student t) is at most 0.05, which keeps the chance of any false difference in the family at or below 5% however many candidates there are; a family of one is the unadjusted test. Each comparison's interval is taken at the level Holm judged it at, 1 − 0.05/d with d its step's divisor (frozen at the step where the procedure stops), so it excludes zero exactly when the comparison is significant. These are not simultaneous intervals. The unadjusted 95% difference is kept for reference.",
  ranking:
    "Ranking orders arms by feasibility, then by objective means; the order names no winner. A candidate is the best observed on the first objective only when its comparison with the baseline is significant within its Holm family and favours the objective, and no other such candidate is indistinguishable from it (a paired 95% interval between the two that includes zero). That last check needs no adjustment: naming one leader requires every one of those tests to reject. A best observed candidate is not a proven global optimum.",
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

  const tests = familyTests(
    metrics.map((m) => m.key),
    plan.arms.map((arm, a) => ({
      role: arm.role,
      status: armStatus(arm, records[a] ?? []),
      replications: records[a] ?? [],
    })),
  );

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
        test: tests(key, a),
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
    resultVersion: 2,
    status: experimentStatus(arms),
    definition,
    seeds: [...plan.seeds],
    metrics: metrics.map((m) => ({ key: m.key, ref: m.ref })),
    assumptions: ASSUMPTIONS,
    arms,
    ranking: rank(definition.objectives, arms),
  };
}

type JudgedArm = Pick<ArmResult, "role" | "status"> & {
  replications: readonly ReplicationRecord[];
};

/** The arm's completed value of `key` by replication index; null where it has none. */
function byReplication(arm: JudgedArm, key: string): (number | null)[] {
  const values: (number | null)[] = [];
  for (const r of arm.replications)
    values[r.replication] = r.status === "completed" ? (r.values[key] ?? null) : null;
  return Array.from(values, (v) => v ?? null);
}

/**
 * Judges each metric's candidates against the baseline (the arm with role "baseline") as one
 * Holm family. Returns the test of arm `index` on `key`; null for the baseline, failed arms and
 * comparisons with fewer than two pairs.
 */
export function familyTests(
  keys: readonly string[],
  arms: readonly JudgedArm[],
): (key: string, index: number) => AdjustedTest | null {
  const baseline = arms.find((a) => a.role === "baseline");
  const members = familyArms(arms.map((a, index) => ({ ...a, index })));
  const byKey = new Map(
    keys.map((key) => [
      key,
      baseline?.replications.some((r) => r.status === "completed")
        ? judgeFamily(
            byReplication(baseline, key),
            members.map((m) => ({ arm: String(m.index), values: byReplication(m, key) })),
          )
        : new Map<string, AdjustedTest | null>(),
    ]),
  );
  return (key, index) => byKey.get(key)?.get(String(index)) ?? null;
}

/**
 * Re-judges a result stored before comparisons carried their Holm family (version 1) from its
 * replications, so its verdict and per-metric tests read like a fresh result's.
 */
export function upgradeResult(old: ExperimentResultV1): ExperimentResult {
  const tests = familyTests(
    old.metrics.map((m) => m.key),
    old.arms,
  );
  const arms = old.arms.map(
    (arm, a): ArmResult => ({
      ...arm,
      summaries: arm.summaries.map((s) => ({ ...s, test: tests(s.metric, a) })),
    }),
  );
  return {
    ...old,
    resultVersion: 2,
    assumptions: ASSUMPTIONS,
    arms,
    ranking: rank(old.definition.objectives, arms),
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
