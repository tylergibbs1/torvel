import type { DatasetSeries } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import {
  barOption,
  bins,
  histogramOption,
  plotLine,
  timePlotOption,
} from "../src/workspace/results/dashboards/dashboard-charts.ts";
import {
  scatterOption,
  scatterPairs,
  stackedOption,
} from "../src/workspace/results/dashboards/xy-charts.ts";
import { SERIES_TYPES } from "../src/workspace/results/EChart.tsx";

// ECharts is imported chart by chart: a series of a type nobody registered draws nothing and
// says nothing (a scatter tile once stayed blank). Every series a dashboard tile asks for must be
// of a registered type.

const series: DatasetSeries = {
  sampling: "interval",
  unit: "number",
  timesSeconds: [0, 60, 120],
  values: [1, 2, 3],
  stride: 1,
  samples: 3,
  final: 3,
};

const typesOf = (option: unknown): string[] =>
  ((option as { series?: { type: string }[] }).series ?? []).map((s) => s.type);

describe("dashboard charts", () => {
  it("only ask for series types EChart registers", () => {
    const line = plotLine("a", [series, series]);
    if (line === null) throw new Error("no line");
    const options = [
      timePlotOption("dark", [line]),
      stackedOption("dark", [line, line]),
      histogramOption("dark", "a", bins([series], 5)),
      barOption("dark", [{ label: "a", mean: 1, half: null, unit: "" }]),
      scatterOption("dark", scatterPairs([series], [series]), { x: "a", y: "b" }),
    ];
    for (const option of options)
      for (const type of typesOf(option)) expect(SERIES_TYPES).toContain(type);
  });
});
