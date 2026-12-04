import { colors } from "@torvel/ui";
import { describe, expect, it } from "vitest";
import type { KpiDefinition, ScenarioResult } from "../src/data/types.ts";
import {
  chartSeries,
  replicationMeansOption,
  utilizationOption,
  wipOption,
} from "../src/workspace/results/charts.ts";
import { SERIES, seriesStyle } from "../src/workspace/results/series.ts";

const wipKpi: KpiDefinition = {
  key: "wip",
  label: "Mean WIP",
  unit: "entities",
  domain: "nonNegative",
  decimals: 1,
  definition: "",
  objective: null,
};
const ctKpi: KpiDefinition = { ...wipKpi, key: "cycleTime", label: "Mean cycle time", unit: "min" };

const scenario = (id: string, wipMean: number, half: number): ScenarioResult => ({
  scenario: id,
  values: {
    throughput: [6, 6.2, 5.9],
    cycleTime: [16.7, 17.3, 57.7],
    wip: [1, 2, 3],
    utilization: [50, 51, 52],
  },
  utilizationByBlock: [{ block: "A", busy: 0.5, blocked: 0.1, starved: 0.1, down: 0, offShift: 0 }],
  busyByBlock: {},
  wipSeries: [0.5, 1.5, 2.5].map((t) => ({
    t,
    mean: wipMean,
    lo: wipMean - half,
    hi: wipMean + half,
  })),
  feasibility: "unknown",
});

const name = (id: string) => id;
const scenarios = (n: number) => Array.from({ length: n }, (_, i) => scenario(`s${i}`, 2, 25));
const numbers = (v: unknown): number[] =>
  Array.isArray(v) ? v.flatMap(numbers) : typeof v === "number" ? [v] : [];

describe("results charts", () => {
  // The bug (R22): idle was the unlabelled gap, so bars stopped short of 100% and nothing said why.
  it("stacks every station to 100%, with idle as a named segment", () => {
    const o = utilizationOption("dark", scenario("a", 1, 1)) as {
      series: { name: string; data: number[] }[];
    };
    expect(o.series.map((x) => x.name)).toContain("Idle");
    const total = o.series.reduce((sum, x) => sum + (x.data[0] ?? 0), 0);
    expect(total).toBeCloseTo(1, 12);
  });

  // The bug: options read CSS variables during render, before the new theme was applied.
  it("paints a light chart with light tokens only, never the dark ones", () => {
    const darkOnly = new Set(
      Object.entries(colors.dark)
        .filter(([k, v]) => colors.light[k as keyof typeof colors.light] !== v)
        .map(([, v]) => v.toLowerCase()),
    );
    const { shown } = chartSeries(scenarios(4), name);
    const options = [
      utilizationOption("light", scenario("a", 1, 1)),
      wipOption("light", shown, wipKpi),
      replicationMeansOption("light", shown, ctKpi),
    ];
    for (const o of options) {
      const hexes =
        JSON.stringify(o)
          .toLowerCase()
          .match(/#[0-9a-f]{6}/g) ?? [];
      expect(hexes.length).toBeGreaterThan(0);
      for (const h of hexes) expect(darkOnly.has(h), h).toBe(false);
    }
  });

  // The bug: the band's lower edge went to −20 and dragged the WIP axis below zero.
  it("floors the axis and interval band of a non-negative KPI at 0", () => {
    const { shown } = chartSeries([scenario("a", 2, 25)], name);
    const o = wipOption("dark", shown, wipKpi) as {
      yAxis: { min?: number; name?: string };
      series: { data: [number, number][]; stack?: string }[];
    };
    expect(o.yAxis.min).toBe(0);
    expect(o.yAxis.name).toBe("entities");
    const lower = o.series.find((s) => s.stack !== undefined);
    for (const [, v] of lower?.data ?? []) expect(v).toBeGreaterThanOrEqual(0);
  });

  it("bins replication means on a value axis whose steps span whole bins", () => {
    const { shown } = chartSeries([scenario("a", 2, 1)], name);
    const o = replicationMeansOption("dark", shown, ctKpi) as {
      xAxis: { type: string; min: number; max: number }[];
      series: { step?: string; data: unknown[] }[];
    };
    const [axis] = o.xAxis;
    expect(axis?.type).toBe("value");
    const [s, interval] = o.series;
    expect(s?.step).toBe("end");
    const steps = (s?.data ?? []) as [number, number][];
    const counts = steps.slice(0, -1).map(([, c]) => c);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(3);
    expect(steps[0]?.[0]).toBe(axis?.min);
    expect(steps.at(-1)?.[0]).toBe(axis?.max);
    expect(Math.min(...numbers(steps))).toBeGreaterThanOrEqual(0);
    // The 95% interval is drawn as a bar on the same axis, clamped to the axis floor.
    expect(interval?.data).toHaveLength(3);
  });
});

describe("scenario series styles", () => {
  // The bug: `i % 4` gave the fifth scenario the baseline's grey and solid line.
  it("gives up to eight scenarios each its own colour and dash, baseline's never reused", () => {
    for (let n = 1; n <= 8; n++) {
      const { shown, omitted } = chartSeries(scenarios(n), name);
      expect(omitted).toBe(0);
      const tokens = shown.map((s) => s.style.token);
      const dashes = shown.map((s) => JSON.stringify(s.style.dash));
      expect(new Set(tokens).size).toBe(n);
      expect(new Set(dashes).size).toBe(n);
      expect(tokens.slice(1)).not.toContain(SERIES[0]?.token);
    }
  });

  it("leaves scenarios past the palette out instead of wrapping onto a taken style", () => {
    expect(seriesStyle(SERIES.length)).toBeNull();
    const { shown, omitted } = chartSeries(scenarios(10), name);
    expect(shown).toHaveLength(8);
    expect(omitted).toBe(2);
  });
});
