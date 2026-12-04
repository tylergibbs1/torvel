import type { Constraint, Estimate, MetricSummary } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import {
  checkConstraint,
  estimate,
  feasibility,
  pairedDifference,
  quantiles,
  rank,
} from "../src/index.ts";

const T_975 = { 3: 3.182446305284263, 7: 2.364624251592785 } as const;

describe("estimate", () => {
  it("gives mean, sample stdev and a Student-t 95% interval", () => {
    const e = estimate([2, 4, 4, 4, 5, 5, 7, 9]);
    if (e.kind !== "interval") throw new Error(`expected interval, got ${e.kind}`);
    const sd = Math.sqrt(32 / 7);
    const half = (T_975[7] * sd) / Math.sqrt(8);
    expect(e.n).toBe(8);
    expect(e.mean).toBe(5);
    expect(e.stdDev).toBeCloseTo(sd, 12);
    expect(e.ci.halfWidth).toBeCloseTo(half, 12);
    expect(e.ci.halfWidth).toBeCloseTo(1.787488, 6);
    expect(e.ci.lower).toBeCloseTo(5 - half, 12);
    expect(e.ci.upper).toBeCloseTo(5 + half, 12);
  });

  it("refuses an interval below two observations, saying why", () => {
    expect(estimate([])).toEqual({ kind: "empty", n: 0 });
    const one = estimate([3.5]);
    expect(one).toMatchObject({ kind: "insufficient", n: 1, mean: 3.5 });
    expect(one).not.toHaveProperty("ci");
    expect(one.kind === "insufficient" && one.reason).toMatch(/at least two/);
  });

  it("gives a zero-width interval for identical values", () => {
    expect(estimate([4, 4, 4])).toMatchObject({ stdDev: 0, ci: { lower: 4, upper: 4 } });
  });
});

describe("quantiles (Hyndman-Fan type 7)", () => {
  it("matches R's default quantile()", () => {
    const q = quantiles([10, 1, 9, 2, 8, 3, 7, 4, 6, 5]);
    expect(q?.method).toBe("hyndman-fan-7");
    expect(q?.sample).toBe("replication values");
    const value = (p: number) => q?.points.find((x) => x.p === p)?.value;
    expect(value(0)).toBe(1);
    expect(value(0.1)).toBeCloseTo(1.9, 12);
    expect(value(0.5)).toBe(5.5);
    expect(value(0.9)).toBeCloseTo(9.1, 12);
    expect(value(1)).toBe(10);
    expect(quantiles([7], [0.5])?.points).toEqual([{ p: 0.5, value: 7 }]);
    expect(quantiles([])).toBeNull();
  });
});

describe("pairedDifference", () => {
  it("differences per common seed, skipping replications missing in either arm", () => {
    const d = pairedDifference("baseline", [12, 13, 14, 15, null], [10, 12, 11, 13, 9]);
    expect(d.pairs).toBe(4);
    if (d.estimate.kind !== "interval") throw new Error("expected interval");
    expect(d.estimate.mean).toBe(2);
    const sd = Math.sqrt(2 / 3);
    expect(d.estimate.stdDev).toBeCloseTo(sd, 12);
    expect(d.estimate.ci.halfWidth).toBeCloseTo((T_975[3] * sd) / 2, 12);
  });

  it("is tighter than an unpaired comparison when arms share noise", () => {
    const base = [10, 20, 30, 40];
    const cand = [11, 21, 31.5, 40.5];
    const paired = pairedDifference("baseline", cand, base).estimate;
    const unpaired = estimate(cand);
    if (paired.kind !== "interval" || unpaired.kind !== "interval") throw new Error();
    expect(paired.ci.halfWidth).toBeLessThan(unpaired.ci.halfWidth / 10);
  });
});

const interval = (lower: number, upper: number): Estimate => ({
  kind: "interval",
  n: 5,
  mean: (lower + upper) / 2,
  stdDev: 1,
  ci: { level: 0.95, lower, upper, halfWidth: (upper - lower) / 2 },
});
const le10: Constraint = {
  metric: { scope: "system", metric: "wipMean" },
  op: "<=",
  threshold: 10,
};

describe("constraints", () => {
  it.each([
    [interval(8, 9), "satisfied", "ci"],
    [interval(8, 10), "satisfied", "ci"],
    [interval(9, 11), "inconclusive", "ci"],
    [interval(10.5, 12), "violated", "ci"],
    [{ kind: "insufficient", n: 1, mean: 11, reason: "" } as Estimate, "violated", "point"],
    [{ kind: "empty", n: 0 } as Estimate, "noData", "none"],
  ])("judges %j as %s", (est, verdict, basis) => {
    expect(checkConstraint(le10, est)).toEqual({ constraint: le10, verdict, basis });
  });

  it("treats strict bounds strictly", () => {
    const lt10 = { ...le10, op: "<" as const };
    expect(checkConstraint(lt10, interval(8, 10)).verdict).toBe("inconclusive");
    expect(checkConstraint(lt10, interval(10, 11)).verdict).toBe("violated");
  });

  it("flags an arm infeasible when any constraint is violated", () => {
    const summary = (est: Estimate): MetricSummary => ({
      metric: "system.wipMean",
      missing: 0,
      estimate: est,
      quantiles: null,
      difference: null,
      test: null,
    });
    expect(feasibility([], []).status).toBe("feasible");
    expect(feasibility([le10], [summary(interval(1, 2))]).status).toBe("feasible");
    expect(feasibility([le10], [summary(interval(9, 11))]).status).toBe("inconclusive");
    expect(feasibility([le10], [summary(interval(11, 12))]).status).toBe("infeasible");
    expect(feasibility([le10], []).status).toBe("unknown");
  });
});

const HOLM = (size: number) => ({ method: "holm", alpha: 0.05, size });

describe("rank", () => {
  type Id = "baseline" | "a" | "b" | "c";
  const KEY = "system.throughputPerHour";
  /** An arm whose throughput replications are `values`, in seed order. */
  const arm = (
    id: Id,
    values: readonly number[],
    status: "feasible" | "infeasible" | "inconclusive" = "feasible",
  ) => ({
    id: id as never,
    role: id === "baseline" ? ("baseline" as const) : ("candidate" as const),
    status: "completed" as const,
    replications: values.map((v, i) => ({
      status: "completed" as const,
      replication: i,
      seed: i + 1,
      eventCount: 0,
      values: { [KEY]: v },
    })),
    summaries: [
      {
        metric: KEY,
        missing: 0,
        estimate: estimate(values),
        quantiles: null,
        difference: null,
        test: null,
      },
    ],
    feasibility: { status, checks: [] },
  });
  const maximize = [
    { metric: { scope: "system", metric: "throughputPerHour" }, direction: "maximize" },
  ] as const;
  const minimize = [{ ...maximize[0], direction: "minimize" }] as const;
  const base = [10, 11, 12, 13, 14];
  const plus = (d: number, jitter = 0) => base.map((v, i) => v + d + (i % 2 ? jitter : -jitter));

  it("names a best observed candidate only when its paired interval clears zero the objective's way", () => {
    const r = rank(
      [...maximize],
      [arm("baseline", base), arm("a", plus(0.5, 0.4)), arm("b", plus(3, 0.1))],
    );
    expect(r?.entries.map((e) => e.arm)).toEqual(["b", "a", "baseline"]);
    if (r?.verdict.kind !== "best") throw new Error(`expected best, got ${r?.verdict.kind}`);
    expect(r.verdict.best.arm).toBe("b");
    expect(r.verdict.best.test.interval.lower).toBeGreaterThan(0);
    expect(r.verdict.family).toEqual(HOLM(2));
    expect(r.statement).toMatch(/not a proven global optimum/);
    expect(JSON.stringify(r)).not.toMatch(/"optimal"|"optimum"\s*:/);
  });

  it("says the metric did not change when every candidate equals the baseline in every replication", () => {
    const r = rank([...maximize], [arm("baseline", base), arm("a", base), arm("b", base)]);
    expect(r?.verdict).toEqual({
      kind: "no-difference",
      reason: "unchanged",
      compared: ["a", "b"],
      family: HOLM(2),
    });
  });

  it("names no best when the leading difference's interval includes zero", () => {
    const r = rank([...maximize], [arm("baseline", base), arm("a", plus(0.3, 0.7))]);
    expect(r?.entries[0]?.arm).toBe("a");
    expect(r?.verdict).toEqual({
      kind: "no-difference",
      reason: "within-noise",
      compared: ["a"],
      family: HOLM(1),
    });
  });

  it("does not call a clear move the wrong way an improvement", () => {
    const r = rank([...minimize], [arm("baseline", base), arm("a", plus(2, 0.1))]);
    expect(r?.verdict).toEqual({
      kind: "no-difference",
      reason: "worse",
      compared: ["a"],
      family: HOLM(1),
    });
    const up = rank([...maximize], [arm("baseline", base), arm("a", plus(2, 0.1))]);
    expect(up?.verdict.kind).toBe("best");
  });

  it("reports a tie when two improvements cannot be told apart", () => {
    const r = rank(
      [...maximize],
      [arm("baseline", base), arm("a", plus(3, 0.1)), arm("b", plus(3.05, 0.3))],
    );
    if (r?.verdict.kind !== "tie") throw new Error(`expected tie, got ${r?.verdict.kind}`);
    expect(r.verdict.tied.map((t) => t.arm).sort()).toEqual(["a", "b"]);
  });

  it("never compares infeasible or failed candidates, and skips failed arms in the order", () => {
    const failed = { ...arm("c", plus(50, 0.1)), status: "failed" as const };
    const r = rank(
      [...maximize],
      [arm("baseline", base), arm("a", plus(9, 0.1), "infeasible"), arm("b", base), failed],
    );
    // The infeasible arm is never named, but it was compared, so the family has two members.
    expect(r?.verdict).toEqual({
      kind: "no-difference",
      reason: "unchanged",
      compared: ["b"],
      family: HOLM(2),
    });
    expect(r?.unranked).toEqual(["c"]);
    const none = rank([...maximize], [arm("baseline", base), arm("a", plus(9, 0.1), "infeasible")]);
    expect(none?.verdict).toEqual({ kind: "no-candidate" });
    expect(rank([], [arm("a", base)])).toBeNull();
  });

  it("cannot judge a single replication", () => {
    const r = rank([...maximize], [arm("baseline", [10]), arm("a", [20])]);
    expect(r?.verdict).toEqual({
      kind: "no-difference",
      reason: "too-few-replications",
      compared: ["a"],
      family: null,
    });
  });
});
