import { describe, expect, it } from "vitest";
import {
  type ExperimentResults,
  goalOf,
  type KpiDefinition,
  type KpiKey,
} from "../src/data/types.ts";
import { comparisons } from "../src/workspace/results/heat.ts";
import { answerOf, callOf, methodNote } from "../src/workspace/results/reading.ts";
import { RAN_WITH } from "./experiment-fixtures.ts";

const BASE = [60.1, 59.8, 60.3, 60.0, 59.9, 60.2, 60.0, 59.7, 60.4, 60.1];
const shift = (d: number) => BASE.map((v) => v + d);
const noisy = BASE.map((v, i) => v + (i % 2 ? 0.3 : -0.25));

const KPI: Record<KpiKey, Omit<KpiDefinition, "objective">> = {
  throughput: {
    key: "throughput",
    label: "Throughput",
    unit: "/h",
    domain: "nonNegative",
    decimals: 1,
    definition: "",
  },
  cycleTime: {
    key: "cycleTime",
    label: "Mean cycle time",
    unit: "min",
    domain: "nonNegative",
    decimals: 1,
    definition: "",
  },
  wip: {
    key: "wip",
    label: "Mean WIP",
    unit: "entities",
    domain: "nonNegative",
    decimals: 1,
    definition: "",
  },
  utilization: {
    key: "utilization",
    label: "Mean station utilization",
    unit: "%",
    domain: "nonNegative",
    decimals: 1,
    definition: "",
  },
};

type Arm = { name: string; values: Partial<Record<KpiKey, readonly number[]>> };

/** Results with every KPI, throughput maximized unless `objective` says otherwise. */
function results(
  arms: readonly Arm[],
  objective: Partial<Record<KpiKey, "maximize" | "minimize">> = { throughput: "maximize" },
): ExperimentResults {
  return {
    experiment: "exp",
    settings: RAN_WITH,
    kpis: (Object.keys(KPI) as KpiKey[]).map(
      (k) => ({ ...KPI[k], objective: objective[k] ?? null }) as KpiDefinition,
    ),
    scenarios: arms.map((a, i) => ({
      scenario: i === 0 ? "baseline" : `arm${i}`,
      name: a.name,
      values: {
        throughput: a.values.throughput ?? BASE,
        cycleTime: a.values.cycleTime ?? BASE,
        wip: a.values.wip ?? BASE,
        utilization: a.values.utilization ?? BASE,
      },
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

const kpiOf = (r: ExperimentResults, key: KpiKey) => {
  const k = r.kpis.find((x) => x.key === key);
  if (!k) throw new Error(key);
  return k;
};
const callFor = (r: ExperimentResults, key: KpiKey) => {
  const [c] = comparisons(r, kpiOf(r, key));
  if (!c) throw new Error("no comparison");
  return callOf(c);
};

describe("direction per KPI goal", () => {
  it("reads lower cycle time and lower WIP as better even when only throughput is the objective", () => {
    const r = results([
      { name: "Peak", values: {} },
      {
        name: "Third station",
        values: { throughput: shift(3), cycleTime: shift(-5), wip: shift(-2) },
      },
    ]);
    expect(goalOf(kpiOf(r, "cycleTime"))).toBe("minimize");
    expect(callFor(r, "throughput")).toBe("better");
    expect(callFor(r, "cycleTime")).toBe("better");
    expect(callFor(r, "wip")).toBe("better");
  });

  it("reads higher cycle time as worse", () => {
    const r = results([
      { name: "Peak", values: {} },
      { name: "Slower", values: { cycleTime: shift(4) } },
    ]);
    expect(callFor(r, "cycleTime")).toBe("worse");
  });

  it("follows a declared objective over the KPI's usual goal", () => {
    const r = results(
      [
        { name: "Peak", values: {} },
        { name: "More WIP", values: { wip: shift(2) } },
      ],
      { wip: "maximize" },
    );
    expect(callFor(r, "wip")).toBe("better");
  });

  it("only says higher or lower for utilization, which has no better side", () => {
    const r = results([
      { name: "Peak", values: {} },
      { name: "Busier", values: { utilization: shift(5) } },
    ]);
    expect(goalOf(kpiOf(r, "utilization"))).toBeNull();
    expect(callFor(r, "utilization")).toBe("higher");
  });

  it("calls a change whose interval includes zero no clear difference, never better or worse", () => {
    const r = results([
      { name: "Peak", values: {} },
      { name: "Same", values: { throughput: noisy, cycleTime: noisy } },
    ]);
    expect(callFor(r, "throughput")).toBe("noClearDifference");
    expect(callFor(r, "cycleTime")).toBe("noClearDifference");
  });
});

describe("the answer heading", () => {
  it("states the objective's change in plain words, the evidence once below it", () => {
    const a = answerOf(
      results([
        { name: "Peak demand, Variant B", values: {} },
        { name: "Third assembly station", values: { throughput: shift(3.6) } },
      ]),
    );
    expect(a.title).toBe("Third assembly station raises throughput by 3.6\u2009/h");
    expect(a.support).toContain("Peak demand, Variant B");
    expect(a.support).toContain("95%");
    expect(a.support).toContain("10 replications");
    expect(a.support).not.toMatch(/Holm/);
  });

  it("says cuts for a better change on a KPI to minimize", () => {
    const a = answerOf(
      results(
        [
          { name: "Peak", values: {} },
          { name: "Faster", values: { cycleTime: shift(-4) } },
        ],
        { cycleTime: "minimize" },
      ),
    );
    expect(a.title).toBe("Faster cuts mean cycle time by 4.0\u2009min");
  });

  it("says no clear difference when the interval crosses zero", () => {
    const a = answerOf(
      results([
        { name: "Peak", values: {} },
        { name: "Same", values: { throughput: noisy } },
      ]),
    );
    expect(a.kind).toBe("no-difference");
    expect(a.title).toBe("No clear difference in throughput");
  });

  it("describes a single scenario without inventing a comparison", () => {
    const a = answerOf(results([{ name: "Peak demand, Variant B", values: {} }]));
    expect(a.kind).toBe("single");
    expect(a.title).toBe("Throughput averages 60.1\u2009/h in Peak demand, Variant B");
    expect(a.title).not.toMatch(/better|worse|raises/);
  });

  it("never names an infeasible scenario as the answer", () => {
    const r = results([
      { name: "Peak", values: {} },
      { name: "Breaks a limit", values: { throughput: shift(5) } },
    ]);
    const infeasible = {
      ...r,
      scenarios: r.scenarios.map((s, i) =>
        i === 1 ? { ...s, feasibility: "infeasible" as const } : s,
      ),
    };
    const a = answerOf(infeasible);
    expect(a.title).not.toContain("Breaks a limit");
    expect(a.hint).toBe("Scenarios that break a constraint are shown but never called best.");
  });

  it("names the largest clear change when no KPI is an objective", () => {
    const a = answerOf(
      results(
        [
          { name: "Peak", values: {} },
          { name: "Leaner", values: { wip: shift(-20) } },
        ],
        {},
      ),
    );
    expect(a.title).toBe("Leaner lowers mean WIP by 20.0\u2009entities");
  });
});

describe("the method note", () => {
  it("names the method once, in a plant engineer's words, without internal ids", () => {
    const note = methodNote(
      results([
        { name: "Peak", values: {} },
        { name: "Third", values: {} },
      ]),
    );
    expect(note).toContain("seeds 1–10");
    expect(note).toContain("Holm");
    expect(note).toContain("1 comparison");
    expect(note).not.toMatch(/\br\d+\b/);
  });
});
