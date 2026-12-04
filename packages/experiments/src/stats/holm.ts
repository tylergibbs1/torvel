import {
  type AdjustedTest,
  type ComparisonFamily,
  type Estimate,
  FAMILY_ALPHA,
} from "@torvel/contracts";
import { pairedDifference } from "./estimate.ts";
import { studentTCdf, studentTQuantile } from "./student-t.ts";

export { FAMILY_ALPHA, pairedDifference };

/** One comparison's place in Holm's step-down procedure. */
export interface HolmStep {
  /** Holm-adjusted p-value: max over earlier steps of min(1, (k − j + 1) p_(j)). */
  adjustedP: number;
  /**
   * The divisor d of the level this comparison is judged at, α/d: its own step's k − j + 1 while
   * the procedure rejects, then the divisor of the step where it stopped. So a raw p-value
   * clears α/d exactly when the comparison is significant.
   */
  divisor: number;
  significant: boolean;
}

/**
 * Holm (1979) step-down over `p` (two-sided p-values, in any order), holding the family-wise
 * error rate at `alpha`. Results are in the input's order. A family of one is the unadjusted test.
 */
export function holm(p: readonly number[], alpha: number = FAMILY_ALPHA): HolmStep[] {
  const k = p.length;
  const order = p.map((_, i) => i).sort((a, b) => (p[a] as number) - (p[b] as number));
  const out: HolmStep[] = new Array(k);
  let running = 0;
  let stopped: number | null = null;
  order.forEach((index, j) => {
    const raw = p[index] as number;
    const scaled = Math.min(1, (k - j) * raw);
    running = Math.max(running, scaled);
    if (stopped === null && scaled > alpha) stopped = k - j;
    out[index] = {
      adjustedP: running,
      divisor: stopped ?? k - j,
      significant: stopped === null,
    };
  });
  return out;
}

/** Two-sided one-sample Student-t p-value of paired differences with this mean and sd. */
export function pairedTTestP(n: number, mean: number, stdDev: number): number {
  if (stdDev === 0) return mean === 0 ? 1 : 0;
  const t = Math.abs(mean) / (stdDev / Math.sqrt(n));
  return Math.min(1, 2 * studentTCdf(-t, n - 1));
}

/** A candidate's values by replication (shared seeds with the baseline); null where missing. */
export interface FamilyMember<A extends string> {
  arm: A;
  values: readonly (number | null)[];
}

/**
 * Judges every member against the baseline as one Holm family. Members with fewer than two
 * paired replications cannot be tested: they map to null and stay out of the family size.
 */
export function judgeFamily<A extends string>(
  baseline: readonly (number | null)[],
  members: readonly FamilyMember<A>[],
): Map<A, AdjustedTest | null> {
  return judgeDifferences(
    members.map((m) => ({
      arm: m.arm,
      difference: pairedDifference("baseline", m.values, baseline).estimate,
    })),
  );
}

/**
 * Judges paired differences that each have their own reference (for example one station's busy
 * share before and after) as one Holm family. Differences without an interval map to null.
 */
export function judgeDifferences<A extends string>(
  members: readonly { arm: A; difference: Estimate }[],
): Map<A, AdjustedTest | null> {
  const out = new Map<A, AdjustedTest | null>();
  const tested = members.flatMap(({ arm, difference: d }) => {
    out.set(arm, null);
    return d.kind === "interval" ? [{ arm, d, p: pairedTTestP(d.n, d.mean, d.stdDev) }] : [];
  });
  if (tested.length === 0) return out;
  const family: ComparisonFamily = { method: "holm", alpha: FAMILY_ALPHA, size: tested.length };
  const steps = holm(tested.map((x) => x.p));
  tested.forEach(({ arm, d, p }, i) => {
    const step = steps[i] as HolmStep;
    const level = 1 - FAMILY_ALPHA / step.divisor;
    const halfWidth = (studentTQuantile(1 - (1 - level) / 2, d.n - 1) * d.stdDev) / Math.sqrt(d.n);
    out.set(arm, {
      family,
      n: d.n,
      mean: d.mean,
      p,
      adjustedP: step.adjustedP,
      interval: { level, lower: d.mean - halfWidth, upper: d.mean + halfWidth, halfWidth },
      significant: step.significant,
    });
  });
  return out;
}
