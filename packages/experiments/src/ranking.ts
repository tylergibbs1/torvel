import {
  type ArmResult,
  type Feasibility,
  metricKey,
  type Objective,
  type Ranking,
  type RankingEntry,
} from "@unbuilt/contracts";

const TIER: Record<Feasibility["status"], number> = {
  feasible: 0,
  inconclusive: 1,
  unknown: 2,
  infeasible: 3,
};

export const RANKING_STATEMENT =
  "Ranked by feasibility (feasible, inconclusive, unknown, infeasible), then by each objective's mean across replications, in the order listed. The top arm is the best observed among the evaluated arms under these settings and seeds, not a proven global optimum: values that were not evaluated may do better, and differences inside the confidence intervals may be noise. Read each candidate's paired difference against the baseline before deciding.";

/**
 * Orders arms by feasibility tier, then lexicographically by objective means.
 * Failed arms and arms without a mean for every objective stay unranked.
 */
export function rank(
  objectives: readonly Objective[],
  arms: readonly Pick<ArmResult, "id" | "status" | "summaries" | "feasibility">[],
): Ranking | null {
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
  const top = entries[0];
  return {
    objectives: [first, ...rest],
    bestObserved: top !== undefined && TIER[top.feasibility] <= 1 ? top.arm : null,
    entries,
    unranked,
    statement: RANKING_STATEMENT,
  };
}
