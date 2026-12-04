import { niceScale } from "@torvel/ui";
import { describe, expect, it } from "vitest";
import type { KpiDefinition, ScenarioResult } from "../src/data/types.ts";
import type { KpiRow } from "../src/workspace/results/reading.ts";
import { kpiDecimals, kpiScale } from "../src/workspace/results/scale.ts";

const kpi = {
  key: "throughput",
  label: "Throughput",
  unit: "/h",
  domain: "nonNegative",
  decimals: 1,
  definition: "",
  objective: "maximize",
} as KpiDefinition;

const row = (mean: number, half: number | null): KpiRow => ({
  scenario: { scenario: "s", name: "S" } as ScenarioResult,
  mean,
  half,
  change: null,
});

describe("KPI axis", () => {
  it("puts round ticks on the plot's edges, around every interval", () => {
    const s = niceScale(10.2, 15.0);
    expect(s.ticks).toEqual([10, 12, 14, 16]);
    expect(s.lo).toBe(s.ticks[0]);
    expect(s.hi).toBe(s.ticks.at(-1));
  });

  it("never goes below zero for a quantity that cannot", () => {
    const s = kpiScale([row(1, 3), row(40, 2)], kpi);
    expect(s.lo).toBe(0);
    expect(s.hi).toBeGreaterThanOrEqual(42);
  });

  it("prints ticks with the step's decimals", () => {
    const s = niceScale(0.12, 0.18);
    expect(s.decimals).toBe(2);
    expect(s.ticks.every((t) => Number(t.toFixed(2)) === t)).toBe(true);
  });
});

describe("KPI precision", () => {
  it("prints every number of a KPI with the decimals its narrowest interval needs", () => {
    expect(kpiDecimals([row(10.72, 0.07), row(14.3, 0.2)], kpi)).toBe(2);
    expect(kpiDecimals([row(148.7, 8.7), row(41, 3.6)], kpi)).toBe(1);
  });
});
