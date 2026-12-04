import type {
  AdjustedTest,
  ComparisonFamily,
  Objective,
  ObjectiveVerdict,
} from "@torvel/contracts";
import { pairedDifference } from "./stats/estimate.ts";
import { judgeFamily } from "./stats/holm.ts";

/** One arm's values of the objective metric, indexed by replication (shared seed); null when missing. */
export interface ArmSeries<A extends string> {
  arm: A;
  values: readonly (number | null)[];
}

/**
 * A candidate in the objective's comparison family. Every candidate with data counts toward the
 * family's size; only a `comparable` one (feasible or inconclusive, not failed) can be named.
 */
export interface Candidate<A extends string> extends ArmSeries<A> {
  comparable: boolean;
}

interface Improvement<A extends string> {
  arm: A;
  test: AdjustedTest;
}

/**
 * `ObjectiveVerdict` with arms named by `A`, so the results view can judge its own scenario ids.
 * `rank` returns it as the contract's type, which the compiler checks for `A = ScenarioRef`.
 */
export type VerdictFor<A extends string> =
  | { kind: "best"; family: ComparisonFamily; best: Improvement<A> }
  | {
      kind: "tie";
      family: ComparisonFamily;
      tied: [Improvement<A>, Improvement<A>, ...Improvement<A>[]];
    }
  | {
      kind: "no-difference";
      reason: Extract<ObjectiveVerdict, { kind: "no-difference" }>["reason"];
      compared: [A, ...A[]];
      family: ComparisonFamily | null;
    }
  | { kind: "no-candidate" };

/**
 * Judges candidates against the baseline on one objective. The paired differences of all
 * candidates form one Holm family (family-wise error ≤ 5%); a candidate improves only when its
 * comparison is significant within that family and favours the objective. The best improvement
 * becomes `best` unless another improvement's paired 95% interval against it includes zero,
 * which makes a `tie`. That last check needs no adjustment: "the leader beats every other
 * improvement" holds only if each pairwise test rejects (an intersection-union test).
 */
export function objectiveVerdict<A extends string>(
  direction: Objective["direction"],
  baseline: ArmSeries<A>["values"],
  candidates: readonly Candidate<A>[],
): VerdictFor<A> {
  const sign = direction === "maximize" ? 1 : -1;
  const judged = judgeFamily(baseline, candidates);
  const compared = candidates.filter(
    (c) =>
      c.comparable && pairedDifference("baseline", c.values, baseline).estimate.kind !== "empty",
  );
  const [first, ...others] = compared;
  if (first === undefined) return { kind: "no-candidate" };
  const tests = compared.flatMap((c) => {
    const test = judged.get(c.arm);
    return test ? [{ series: c, test }] : [];
  });
  const family = [...judged.values()].find((t) => t !== null)?.family ?? null;

  const improvements = tests
    .filter(({ test }) => test.significant && sign * test.mean > 0)
    .sort((a, b) => sign * (b.test.mean - a.test.mean));
  const [leader] = improvements;
  if (leader === undefined || family === null) {
    const reason = tests.some((x) => x.test.significant)
      ? "worse"
      : tests.length < compared.length
        ? "too-few-replications"
        : tests.every((x) => x.test.mean === 0 && x.test.interval.halfWidth === 0)
          ? "unchanged"
          : "within-noise";
    return {
      kind: "no-difference",
      reason,
      compared: [first.arm, ...others.map((c) => c.arm)],
      family,
    };
  }
  const tied = improvements.filter((x) => {
    if (x === leader) return true;
    const lead = pairedDifference("baseline", leader.series.values, x.series.values).estimate;
    return lead.kind !== "interval" || !(lead.ci.lower > 0 || lead.ci.upper < 0);
  });
  const strip = ({ series, test }: (typeof improvements)[number]): Improvement<A> => ({
    arm: series.arm,
    test,
  });
  const [a, b, ...rest] = tied.map(strip);
  return a !== undefined && b !== undefined
    ? { kind: "tie", family, tied: [a, b, ...rest] }
    : { kind: "best", family, best: strip(leader) };
}
