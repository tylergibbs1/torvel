// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DistributionPanel, SeriesPanel } from "../src/workspace/results/AnalysisPanels.tsx";
import { histogramOption, seriesOption } from "../src/workspace/results/analysis-charts.ts";

// ECharts needs a canvas; the panels are tested for their labels and notes, the options above.
vi.mock("../src/workspace/results/EChart.tsx", () => ({
  EChart: ({ label }: { label: string }) => <div role="img" aria-label={label} />,
}));

const series = {
  label: "Work in process",
  points: [0, 1800, 3600].map((timeSeconds, i) => ({
    timeSeconds,
    mean: 2 + i,
    ci95: { lower: 1 + i, upper: 3 + i },
  })),
  warmup: { suggestedSeconds: 1800, reliable: true },
};
const distribution = {
  label: "Cycle time of part",
  histogram: { edges: [0, 10, 20, 30], counts: [4, 9, 2] },
  percentiles: [{ p: 0.95, pooled: 24 }],
};

describe("analysis charts", () => {
  it("draws the band as lower plus width, in model hours, with the warm-up marked", () => {
    const o = seriesOption("dark", series) as {
      series: { data: [number, number | null][]; markLine?: { data: { xAxis: number }[] } }[];
    };
    const [lower, width, line] = o.series;
    expect(lower?.data[1]).toEqual([0.5, 2]);
    expect(width?.data[1]).toEqual([0.5, 2]);
    expect(line?.data.map((d) => d[1])).toEqual([2, 3, 4]);
    expect(line?.markLine?.data[0]?.xAxis).toBe(0.5);
  });

  it("puts each bar at its bin centre and marks the percentiles", () => {
    const o = histogramOption("light", distribution) as {
      series: { data: [number, number][]; markLine: { data: { xAxis: number }[] } }[];
    };
    expect(o.series[0]?.data).toEqual([
      [5, 4],
      [15, 9],
      [25, 2],
    ]);
    expect(o.series[0]?.markLine.data.map((d) => d.xAxis)).toEqual([24]);
  });

  it("labels both panels and says when the warm-up is unreliable", () => {
    render(
      <SeriesPanel data={{ ...series, warmup: { suggestedSeconds: 3000, reliable: false } }} />,
    );
    expect(screen.getByRole("img", { name: "Work in process" })).toBeTruthy();
    expect(screen.getByText(/Run longer/)).toBeTruthy();
    render(<DistributionPanel data={distribution} />);
    expect(screen.getByRole("img", { name: "Cycle time of part" })).toBeTruthy();
  });
});
