import type { Constraint, Estimate, MetricSummary } from "@unbuilt/contracts";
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
    });
    expect(feasibility([], []).status).toBe("feasible");
    expect(feasibility([le10], [summary(interval(1, 2))]).status).toBe("feasible");
    expect(feasibility([le10], [summary(interval(9, 11))]).status).toBe("inconclusive");
    expect(feasibility([le10], [summary(interval(11, 12))]).status).toBe("infeasible");
    expect(feasibility([le10], []).status).toBe("unknown");
  });
});

describe("rank", () => {
  const arm = (
    id: "baseline" | "a" | "b" | "c",
    mean: number,
    status: "feasible" | "infeasible",
  ) => ({
    id: id as never,
    status: "completed" as const,
    summaries: [
      {
        metric: "system.throughputPerHour",
        missing: 0,
        estimate: interval(mean - 1, mean + 1),
        quantiles: null,
        difference: null,
      },
    ],
    feasibility: { status, checks: [] },
  });
  const maximize = [
    { metric: { scope: "system", metric: "throughputPerHour" }, direction: "maximize" },
  ] as const;

  it("puts feasible arms first and calls the top one best observed, never optimal", () => {
    const r = rank(
      [...maximize],
      [arm("baseline", 5, "feasible"), arm("a", 9, "infeasible"), arm("b", 7, "feasible")],
    );
    expect(r?.entries.map((e) => e.arm)).toEqual(["b", "baseline", "a"]);
    expect(r?.bestObserved).toBe("b");
    expect(r?.statement).toMatch(/best observed/);
    expect(r?.statement).toMatch(/not a proven global optimum/);
    expect(JSON.stringify(r)).not.toMatch(/"optimal"|"optimum"\s*:/);
  });

  it("names no best when every arm is infeasible, and skips failed arms", () => {
    const failed = { ...arm("c", 100, "feasible"), status: "failed" as const };
    const r = rank([...maximize], [arm("a", 9, "infeasible"), failed]);
    expect(r?.bestObserved).toBeNull();
    expect(r?.unranked).toEqual(["c"]);
    expect(rank([], [arm("a", 1, "feasible")])).toBeNull();
  });
});
