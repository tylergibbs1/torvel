import { sampleRamp } from "@torvel/ui";
import { describe, expect, it } from "vitest";
import type { ExperimentResults, KpiDefinition, KpiKey, ObjectId } from "../src/data/types.ts";
import type { Comparison } from "../src/lib/stats.ts";
import { estimate, judgeKpi } from "../src/lib/stats.ts";
import { type GridArm, sweepGrid } from "../src/workspace/experiments/grid.ts";
import type { ParameterRow } from "../src/workspace/experiments/parameter-rows.ts";
import {
  comparisonHeat,
  comparisons,
  gridLargest,
  largestDifference,
  largestJudged,
  tileFill,
} from "../src/workspace/results/heat.ts";
import { RAN_WITH } from "./experiment-fixtures.ts";

const BASE = [60.1, 59.8, 60.3, 60.0, 59.9, 60.2, 60.0, 59.7, 60.4, 60.1];
const shift = (d: number) => BASE.map((v) => v + d);
const noisy = BASE.map((v, i) => v + (i % 2 ? 0.3 : -0.25));

const kpi = (objective: KpiDefinition["objective"]): KpiDefinition =>
  ({
    key: "throughput",
    label: "Throughput",
    unit: "/h",
    domain: "nonNegative",
    decimals: 1,
    definition: "",
    objective,
  }) as KpiDefinition;

function results(
  objective: KpiDefinition["objective"],
  tp: Record<string, readonly number[]>,
): ExperimentResults {
  const values = (v: readonly number[]): Record<KpiKey, readonly number[]> => ({
    throughput: v,
    cycleTime: BASE,
    wip: BASE,
    utilization: BASE,
  });
  return {
    experiment: "exp",
    settings: RAN_WITH,
    kpis: [kpi(objective)],
    scenarios: Object.entries(tp).map(([scenario, v]) => ({
      scenario,
      name: scenario,
      values: values(v),
      utilizationByBlock: [],
      busyByBlock: {},
      wipSeries: [],
      feasibility: "unknown" as const,
    })),
    replications: BASE.length,
    seeds: BASE.map((_, i) => i + 1),
    provenance: { revision: null, modelHash: "" },
    partial: null,
    study: null,
  };
}

describe("comparison cell heat", () => {
  it("leaves a difference whose interval includes zero untinted", () => {
    const r = results("maximize", { baseline: BASE, a: noisy });
    const [c] = comparisons(r, kpi("maximize"));
    expect(comparisonHeat(c ?? null, largestJudged(comparisons(r, kpi("maximize"))))).toBeNull();
  });

  it("leaves a KPI with no better side untinted, however clear its change", () => {
    const util = { ...kpi(null), key: "utilization", unit: "%" } as KpiDefinition;
    const r = results(null, { baseline: BASE, a: shift(2) });
    const busier = {
      ...r,
      scenarios: r.scenarios.map((s) => ({
        ...s,
        values: { ...s.values, utilization: s.values.throughput },
      })),
    };
    const cs = comparisons(busier, util);
    expect(cs[0]?.difference.judged?.significant).toBe(true);
    expect(comparisonHeat(cs[0] ?? null, 2)).toBeNull();
  });

  it("tints a KPI by its usual goal when the experiment did not make it an objective", () => {
    const r = results(null, { baseline: BASE, a: shift(2) });
    const cs = comparisons(r, kpi(null));
    expect(comparisonHeat(cs[0] ?? null, 2)).not.toBeNull();
  });

  it("puts better on the blue end and worse on the orange end, whichever way the objective points", () => {
    for (const objective of ["maximize", "minimize"] as const) {
      const r = results(objective, { baseline: BASE, up: shift(1), down: shift(-1) });
      const cs = comparisons(r, kpi(objective));
      const largest = largestJudged(cs);
      const [up, down] = cs.map((c) => comparisonHeat(c, largest));
      const better = objective === "maximize" ? up : down;
      const worse = objective === "maximize" ? down : up;
      expect(better).toBe(sampleRamp("diverging", 0));
      expect(worse).toBe(sampleRamp("diverging", 1));
    }
  });

  // Paired differences 0.6, 1.4, 0.2, 1.1, 0.7 (p = 0.018): clear of zero alone, not among four.
  it("tints only differences that survive Holm's adjustment for every candidate", () => {
    const five = BASE.slice(0, 5);
    const lucky = five.map((v, i) => v + ([0.6, 1.4, 0.2, 1.1, 0.7][i] ?? 0));
    const flat = (d: number) => five.map((v, i) => v + d * (i % 2 ? 1 : -1));
    const alone = results("maximize", { baseline: five, a: lucky });
    expect(comparisonHeat(comparisons(alone, kpi("maximize"))[0] ?? null, 1)).not.toBeNull();
    const four = results("maximize", { baseline: five, a: lucky, b: flat(0.5), c: flat(0.4) });
    const cs = comparisons(four, kpi("maximize"));
    expect(cs.map((c) => comparisonHeat(c, 1))).toEqual([null, null, null]);
    for (const c of cs)
      expect(c.difference.judged?.family).toEqual({ method: "holm", alpha: 0.05, size: 3 });
  });

  it("tints a smaller significant difference less strongly than the largest", () => {
    const r = results("maximize", { baseline: BASE, big: shift(2), small: shift(0.5) });
    const cs = comparisons(r, kpi("maximize"));
    const largest = largestJudged(cs);
    expect(comparisonHeat(cs[0] ?? null, largest)).toBe(sampleRamp("diverging", 0));
    expect(comparisonHeat(cs[1] ?? null, largest)).not.toBe(sampleRamp("diverging", 0));
    expect(comparisonHeat(cs[1] ?? null, largest)).not.toBe(sampleRamp("diverging", 0.5));
  });
});

describe("headline without an objective", () => {
  it("names the largest significant paired difference", () => {
    const r = results(null, { baseline: BASE, a: shift(0.5), b: shift(-3), c: noisy });
    expect(largestDifference(r)).toMatchObject({ scenario: "b" });
  });

  it("names nothing when every interval includes zero", () => {
    expect(largestDifference(results(null, { baseline: BASE, a: noisy }))).toBeNull();
  });
});

const row = (parameter: string, baseline: string, values: (string | null)[]): ParameterRow => ({
  key: `blk|${parameter}`,
  object: "blk" as ObjectId,
  parameter,
  baseline,
  values,
});

describe("grid-search heatmap", () => {
  const ids = ["s1", "s2", "s3", "s4"];
  // capacity × buffer: (1,5) (2,5) (1,10) (2,10); s1 keeps both baselines.
  const rows = [
    row("capacity", "1", [null, "2", null, "2"]),
    row("buffer", "5", [null, null, "10", "10"]),
  ];

  it("lays two swept parameters out as x and y, ordered numerically", () => {
    const g = sweepGrid(
      [row("capacity", "1", [null, "10", "2"]), row("buffer", "5", ["10", null, "5"])],
      ["a", "b", "c"],
      [],
    );
    expect(g?.x.values).toEqual(["1", "2", "10"]);
    expect(g?.y.values).toEqual(["5", "10"]);
  });

  const arm = (
    scenario: string,
    values: readonly number[],
    objective: KpiDefinition["objective"] = "maximize",
    feasibility: "feasible" | "infeasible" | "unknown" = "unknown",
  ): GridArm =>
    scenario === "s1"
      ? { role: "baseline", scenario, mean: estimate(values) }
      : {
          role: "candidate",
          scenario,
          mean: estimate(values),
          comparison: judgeKpi(kpi(objective), BASE, [values])[0] as Comparison,
          feasibility,
        };

  it("hatches infeasible arms and leaves unvisited points empty, never colouring them", () => {
    const g = sweepGrid(rows, ids.slice(0, 3), [
      arm("s1", BASE),
      arm("s2", shift(3), "maximize", "infeasible"),
      arm("s3", shift(2), "maximize", "feasible"),
    ]);
    const kinds = g?.tiles.map((r) => r.map((t) => t.kind));
    expect(kinds).toEqual([
      ["baseline", "infeasible"],
      ["candidate", "notRun"],
    ]);
    const largest = g ? gridLargest(g) : 0;
    const fills = g?.tiles.map((r) => r.map((t) => tileFill(t, largest).kind));
    expect(fills).toEqual([
      ["baseline", "hatch"],
      ["ramp", "empty"],
    ]);
  });

  // The bug: means were min-max normalised, so 6.0 vs 6.3 /h (−0.3 ± 0.5) got opposite ends.
  it("leaves every tile neutral when no difference is clear of noise", () => {
    const g = sweepGrid(rows, ids, [
      arm("s1", BASE),
      arm("s2", noisy),
      arm(
        "s3",
        BASE.map((v, i) => v + (i % 2 ? -0.3 : 0.28)),
      ),
      arm(
        "s4",
        noisy.map((v) => v + 0.01),
      ),
    ]);
    if (!g) throw new Error("expected a grid");
    const largest = gridLargest(g);
    for (const tile of g.tiles.flat())
      expect(["neutral", "baseline"]).toContain(tileFill(tile, largest).kind);
  });

  it("puts the better tile at the blue end whichever way the objective points", () => {
    for (const objective of ["maximize", "minimize"] as const) {
      const g = sweepGrid(rows, ids, [
        arm("s1", BASE),
        arm("s2", shift(1), objective),
        arm("s3", shift(-1), objective),
        arm("s4", noisy, objective),
      ]);
      if (!g) throw new Error("expected a grid");
      const largest = gridLargest(g);
      const fill = (scenario: string) =>
        tileFill(g.tiles.flat().find((t) => t.scenario === scenario) as never, largest);
      const [better, worse] = objective === "maximize" ? ["s2", "s3"] : ["s3", "s2"];
      expect(fill(better as string)).toEqual({ kind: "ramp", colour: sampleRamp("diverging", 0) });
      expect(fill(worse as string)).toEqual({ kind: "ramp", colour: sampleRamp("diverging", 1) });
      expect(fill("s4").kind).toBe("neutral");
    }
  });

  it("gives no tint to a KPI with no better side, such as utilization", () => {
    const util = { ...kpi(null), key: "utilization", unit: "%" } as KpiDefinition;
    const busier: GridArm = {
      role: "candidate",
      scenario: "s2",
      mean: estimate(shift(3)),
      comparison: judgeKpi(util, BASE, [shift(3)])[0] as Comparison,
      feasibility: "unknown",
    };
    const g = sweepGrid(rows, ids, [arm("s1", BASE), busier]);
    if (!g) throw new Error("expected a grid");
    const s2 = g.tiles.flat().find((t) => t.scenario === "s2");
    expect(s2 && tileFill(s2, gridLargest(g)).kind).toBe("neutral");
  });

  it("is not a grid unless exactly two parameters vary", () => {
    expect(sweepGrid([rows[0] as ParameterRow], ids, [])).toBeNull();
    expect(sweepGrid([...rows, row("speed", "1", ["2", null, null, null])], ids, [])).toBeNull();
    expect(
      sweepGrid([...rows, row("speed", "1", ["1", null, null, null])], ids, []),
    ).not.toBeNull();
  });
});
