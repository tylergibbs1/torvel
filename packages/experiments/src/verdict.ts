import type { IntervalEstimate, Objective, ObjectiveVerdict } from "@unbuilt/contracts";
import { pairedDifference } from "./stats/estimate.ts";

/** One arm's values of the objective metric, indexed by replication (shared seed); null when missing. */
export interface ArmSeries<A extends string> {
  arm: A;
  values: readonly (number | null)[];
}

interface Improvement<A extends string> {
  arm: A;
  difference: IntervalEstimate;
}

/**
 * `ObjectiveVerdict` with arms named by `A`, so the results view can judge its own scenario ids.
 * `rank` returns it as the contract's type, which the compiler checks for `A = ScenarioRef`.
 */
export type VerdictFor<A extends string> =
  | { kind: "best"; best: Improvement<A> }
  | { kind: "tie"; tied: [Improvement<A>, Improvement<A>, ...Improvement<A>[]] }
  | {
      kind: "no-difference";
      reason: Extract<ObjectiveVerdict, { kind: "no-difference" }>["reason"];
      compared: [A, ...A[]];
    }
  | { kind: "no-candidate" };

const clearOfZero = (d: IntervalEstimate) => d.ci.lower > 0 || d.ci.upper < 0;

/**
 * Judges candidates against the baseline on one objective from paired per-replication
 * differences. A candidate improves only when its paired 95% interval excludes zero on the
 * objective's side; the best improvement becomes `best` unless another improvement's paired
 * difference against it includes zero, which makes a `tie`. Pass only the candidates that may be
 * compared (feasible, not failed).
 */
export function objectiveVerdict<A extends string>(
  direction: Objective["direction"],
  baseline: ArmSeries<A>["values"],
  candidates: readonly ArmSeries<A>[],
): VerdictFor<A> {
  const sign = direction === "maximize" ? 1 : -1;
  const compared = candidates.flatMap((c) => {
    const d = pairedDifference("baseline", c.values, baseline).estimate;
    return d.kind === "empty" ? [] : [{ series: c, difference: d }];
  });
  const [first, ...others] = compared;
  if (first === undefined) return { kind: "no-candidate" };

  const improvements = compared
    .flatMap(({ series, difference: d }): (Improvement<A> & { series: ArmSeries<A> })[] =>
      d.kind === "interval" && clearOfZero(d) && sign * d.mean > 0
        ? [{ arm: series.arm, difference: d, series }]
        : [],
    )
    .sort((a, b) => sign * (b.difference.mean - a.difference.mean));
  const [leader] = improvements;
  if (leader === undefined) {
    const intervals = compared.flatMap((c) =>
      c.difference.kind === "interval" ? [c.difference] : [],
    );
    const reason = intervals.some(clearOfZero)
      ? "worse"
      : intervals.length < compared.length
        ? "too-few-replications"
        : intervals.every((d) => d.mean === 0 && d.stdDev === 0)
          ? "unchanged"
          : "within-noise";
    return {
      kind: "no-difference",
      reason,
      compared: [first.series.arm, ...others.map((c) => c.series.arm)],
    };
  }
  const tied = improvements.filter((x) => {
    if (x === leader) return true;
    const lead = pairedDifference("baseline", leader.series.values, x.series.values).estimate;
    return lead.kind !== "interval" || !clearOfZero(lead);
  });
  const strip = ({ arm, difference }: Improvement<A>): Improvement<A> => ({ arm, difference });
  const [a, b, ...rest] = tied.map(strip);
  return a !== undefined && b !== undefined
    ? { kind: "tie", tied: [a, b, ...rest] }
    : { kind: "best", best: strip(leader) };
}
