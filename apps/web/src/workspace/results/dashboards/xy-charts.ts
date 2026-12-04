import type { DashboardItemInput, DatasetSeries } from "@torvel/contracts";
import { type ColorToken, colors, type ThemeName } from "@torvel/ui";
import { fmt, trimmed } from "../../../lib/format.ts";
import { t } from "../../../locales/t.ts";
import type { ChartOption } from "../EChart.tsx";
import type { PlotLine } from "./dashboard-charts.ts";

// Stacked time plots and scatter plots of datasets, and the axis settings every plotted tile
// takes. Same tokens and dashes as dashboard-charts.ts (docs/DESIGN.md).

const SERIES: readonly ColorToken[] = [
  "series-1",
  "series-2",
  "series-3",
  "series-4",
  "series-5",
  "series-6",
];
const DASHES: readonly (number[] | "solid")[] = [
  "solid",
  [6, 3],
  [2, 3],
  [8, 3, 2, 3],
  [1, 2],
  [10, 4],
];

export type Axes = NonNullable<DashboardItemInput["axes"]>;

/** The value in force at `t`: the last point at or before it, 0 before the first. */
function valueAt(points: readonly (readonly [number, number])[], at: number): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((points[mid]?.[0] ?? 0) <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo === 0 ? 0 : (points[lo - 1]?.[1] ?? 0);
}

const times = (all: readonly (readonly number[])[]) =>
  [...new Set(all.flat())].sort((a, b) => a - b);

/** Each layer's value at every instant any layer has a point at, ready to stack. */
function stackedLayers(lines: readonly PlotLine[]): {
  readonly name: string;
  readonly points: readonly (readonly [number, number])[];
}[] {
  const at = times(lines.map((l) => l.points.map(([x]) => x)));
  return lines.map((l) => ({ name: l.name, points: at.map((x) => [x, valueAt(l.points, x)]) }));
}

/** One point per instant either dataset has a point at, for every replication both recorded. */
export function scatterPairs(
  xs: readonly DatasetSeries[],
  ys: readonly DatasetSeries[],
): (readonly [number, number])[] {
  return xs.flatMap((a, r) => {
    const b = ys[r];
    if (b === undefined) return [];
    const pa = a.timesSeconds.map((s, i) => [s, a.values[i] ?? 0] as const);
    const pb = b.timesSeconds.map((s, i) => [s, b.values[i] ?? 0] as const);
    return times([a.timesSeconds, b.timesSeconds]).map(
      (s) => [valueAt(pa, s), valueAt(pb, s)] as const,
    );
  });
}

function axis(c: (token: ColorToken) => string) {
  return {
    axisLine: { lineStyle: { color: c("line-strong") } },
    axisTick: { show: false },
    axisLabel: { color: c("text-faint"), fontSize: 11 },
    splitLine: { lineStyle: { color: c("line") } },
    nameTextStyle: { color: c("text-faint"), fontSize: 11 },
  };
}

const tooltip = (c: (token: ColorToken) => string, trigger: "axis" | "item") => ({
  trigger,
  backgroundColor: c("surface-2"),
  borderColor: c("line-strong"),
  textStyle: { color: c("text"), fontSize: 12 },
});

export function stackedOption(theme: ThemeName, lines: readonly PlotLine[]): ChartOption {
  const c = (token: ColorToken) => colors[theme][token];
  const layers = stackedLayers(lines);
  return {
    animationDuration: 300,
    grid: { left: 44, right: 16, top: 28, bottom: 28 },
    legend: {
      top: 0,
      left: 0,
      itemWidth: 24,
      itemHeight: 8,
      textStyle: { color: c("text-muted"), fontSize: 11 },
      data: layers.map((l) => l.name),
    },
    tooltip: { ...tooltip(c, "axis"), valueFormatter: (v: number) => fmt(v, 2) },
    xAxis: {
      type: "value",
      name: t("results.axis.modelHours"),
      nameLocation: "end",
      min: 0,
      ...axis(c),
      splitLine: { show: false },
      axisLabel: { ...axis(c).axisLabel, formatter: (v: number) => trimmed(v, 2) },
    },
    yAxis: { type: "value", min: 0, ...axis(c) },
    series: layers.map((layer, i) => {
      const colour = c(SERIES[i % SERIES.length] ?? "series-1");
      return {
        name: layer.name,
        type: "line",
        stack: "total",
        step: "end",
        data: layer.points.map(([x, y]) => [x, y]),
        lineStyle: { color: colour, width: 1.5, type: DASHES[i % DASHES.length] },
        areaStyle: { color: colour, opacity: 0.3 },
        itemStyle: { color: colour },
        symbol: "none",
      };
    }),
  };
}

export function scatterOption(
  theme: ThemeName,
  pairs: readonly (readonly [number, number])[],
  names: { readonly x: string; readonly y: string },
): ChartOption {
  const c = (token: ColorToken) => colors[theme][token];
  return {
    animationDuration: 300,
    grid: { left: 44, right: 16, top: 28, bottom: 36 },
    tooltip: {
      ...tooltip(c, "item"),
      formatter: (p: { value: [number, number] }) =>
        `${names.x}: ${fmt(p.value[0], 2)}<br/>${names.y}: ${fmt(p.value[1], 2)}`,
    },
    xAxis: {
      type: "value",
      name: names.x,
      nameLocation: "middle",
      nameGap: 22,
      ...axis(c),
      splitLine: { show: false },
    },
    yAxis: { type: "value", name: names.y, nameLocation: "end", ...axis(c) },
    series: [
      {
        type: "scatter",
        symbolSize: 5,
        data: pairs.map(([x, y]) => [x, y]),
        itemStyle: { color: c("series-1"), opacity: 0.6 },
      },
    ],
  };
}

type AxisOption = Record<string, unknown>;

/** A plot over model time drawn to the run's horizon, so the run under way fills it as it goes. */
export function overRun(option: ChartOption, horizonHours: number): ChartOption {
  const o = option as { xAxis?: AxisOption };
  return { ...option, xAxis: { ...o.xAxis, max: horizonHours } } as ChartOption;
}

/** The item's axis titles and fixed y range over what the chart chose. */
export function withAxes(option: ChartOption, axes: Axes | undefined): ChartOption {
  if (axes === undefined) return option;
  const o = option as { xAxis?: AxisOption; yAxis?: AxisOption; grid?: AxisOption };
  const xAxis = {
    ...o.xAxis,
    ...(axes.xTitle === undefined ? {} : { name: axes.xTitle }),
  };
  const yAxis = {
    ...o.yAxis,
    ...(axes.yTitle === undefined ? {} : { name: axes.yTitle, nameLocation: "end" }),
    ...(axes.yMin === undefined ? {} : { min: axes.yMin }),
    ...(axes.yMax === undefined ? {} : { max: axes.yMax }),
  };
  // A y title sits above the plot, under a legend when the chart has one.
  const top = Number(o.grid?.top ?? 0) + (axes.yTitle === undefined ? 0 : 14);
  return { ...option, xAxis, yAxis, grid: { ...o.grid, top } } as ChartOption;
}
