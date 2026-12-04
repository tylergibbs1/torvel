import {
  type ArmResult,
  type Feasibility,
  metricKey,
  type Objective,
  type Ranking,
  type RankingEntry,
  type ReplicationRecord,
} from "@torvel/contracts";
import { objectiveVerdict } from "./verdict.ts";

const TIER: Record<Feasibility["status"], number> = {
  feasible: 0,
  inconclusive: 1,
  unknown: 2,
  infeasible: 3,
};

export const RANKING_STATEMENT =
  "Ranked by feasibility (feasible, inconclusive, unknown, infeasible), then by each objective's mean across replications, in the order listed. The order alone names no winner: a candidate is the best observed on the first objective only when its paired difference against the baseline favours the objective and is significant after Holm's adjustment for every candidate compared (family-wise error at most 5%), and no other such candidate is indistinguishable from it (that is a tie). Failed candidates are never compared; infeasible ones count toward the family but are never named. A best observed candidate is the best among the evaluated arms under these settings and seeds, not a proven global optimum: values that were not evaluated may do better.";

type RankedArm = Pick<ArmResult, "id" | "role" | "status" | "summaries" | "feasibility"> & {
  replications: readonly ReplicationRecord[];
};

/** The arm's value of `key` by replication index; null where the replication has none. */
function series(arm: RankedArm, key: string): (number | null)[] {
  const values: (number | null)[] = [];
  for (const r of arm.replications)
    values[r.replication] = r.status === "completed" ? (r.values[key] ?? null) : null;
  return Array.from(values, (v) => v ?? null);
}

/**
 * The candidates in every metric's comparison family: all but failed arms. An infeasible arm is
 * still compared (it widens the family), it is only never named best.
 */
export function familyArms<T extends Pick<ArmResult, "role" | "status">>(arms: readonly T[]): T[] {
  return arms.filter((a) => a.role === "candidate" && a.status !== "failed");
}

/**
 * Orders arms by feasibility tier, then lexicographically by objective means, and judges the
 * first objective from paired differences (see `objectiveVerdict`). Failed arms and arms without
 * a mean for every objective stay unranked.
 */
export function rank(objectives: readonly Objective[], arms: readonly RankedArm[]): Ranking | null {
  const [first, ...rest] = objectives;
  if (first === undefined) return null;
  const keys = objectives.map((o) => metricKey(o.metric));
  const ranked: Omit<RankingEntry, "rank">[] = [];
  const unranked: ArmResult["id"][] = [];
  for (const arm of arms) {
    const means = keys.map((k) => {
      const est = arm.summaries.find((s) => s.metric === k)?.estimate;
      return est === undefined || est.kind === "empty" ? null : est.mean;
    });
    if (arm.status !== "failed" && means.every((m): m is number => m !== null)) {
      ranked.push({ arm: arm.id, feasibility: arm.feasibility.status, objectiveMeans: means });
    } else unranked.push(arm.id);
  }
  ranked.sort((a, b) => {
    const tier = TIER[a.feasibility] - TIER[b.feasibility];
    if (tier !== 0) return tier;
    for (const [i, o] of objectives.entries()) {
      const d = (a.objectiveMeans[i] as number) - (b.objectiveMeans[i] as number);
      if (d !== 0) return o.direction === "maximize" ? -d : d;
    }
    return 0;
  });
  const entries = ranked.map((e, i) => ({ rank: i + 1, ...e }));
  const key = metricKey(first.metric);
  const baseline = arms.find((a) => a.role === "baseline");
  return {
    objectives: [first, ...rest],
    verdict: objectiveVerdict(
      first.direction,
      baseline === undefined ? [] : series(baseline, key),
      familyArms(arms).map((a) => ({
        arm: a.id,
        values: series(a, key),
        comparable: TIER[a.feasibility.status] <= 1,
      })),
    ),
    entries,
    unranked,
    statement: RANKING_STATEMENT,
  };
}
