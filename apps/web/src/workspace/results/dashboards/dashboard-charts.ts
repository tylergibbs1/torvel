import type { DatasetSeries } from "@torvel/contracts";
import { type ColorToken, colors, type ThemeName } from "@torvel/ui";
import { fmt, trimmed } from "../../../lib/format.ts";
import { t } from "../../../locales/t.ts";
import type { ChartOption } from "../EChart.tsx";

/**
 * ECharts options for dashboard tiles: time plots of datasets, histograms of a dataset's values
 * and bars of metric means. Series take the chart tokens in order (series-1 first) and each has
 * its own dash, so no line is told apart by colour alone (docs/DESIGN.md).
 */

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

const ink = (theme: ThemeName) => (token: ColorToken) => colors[theme][token];

function axis(c: (token: ColorToken) => string) {
  return {
    axisLine: { lineStyle: { color: c("line-strong") } },
    axisTick: { show: false },
    axisLabel: { color: c("text-faint"), fontSize: 11 },
    splitLine: { lineStyle: { color: c("line") } },
    nameTextStyle: { color: c("text-faint"), fontSize: 11 },
  };
}

function tooltip(c: (token: ColorToken) => string, trigger: "axis" | "item" = "axis") {
  return {
    trigger,
    backgroundColor: c("surface-2"),
    borderColor: c("line-strong"),
    textStyle: { color: c("text"), fontSize: 12 },
  };
}

/** One dataset as a plotted line: interval samples get a mean and band, change samples do not. */
export interface PlotLine {
  readonly name: string;
  /** [hours, value]. */
  readonly points: readonly (readonly [number, number])[];
  /** [hours, lower, upper] of the 95% band; empty when there is none. */
  readonly band: readonly (readonly [number, number, number])[];
  readonly step: boolean;
}

const HOUR = 3600;

/** Mean and band across replications for interval samples; the first replication otherwise. */
export function plotLine(name: string, all: readonly DatasetSeries[]): PlotLine | null {
  const first = all[0];
  if (first === undefined) return null;
  if (first.sampling === "change") {
    return {
      name,
      points: first.timesSeconds.map((s, i) => [s / HOUR, first.values[i] ?? 0] as const),
      band: [],
      step: true,
    };
  }
  const n = Math.min(...all.map((s) => s.values.length));
  const seen = all.flatMap((s) => s.values);
  const lo = Math.min(...seen);
  const hi = Math.max(...seen);
  const points: [number, number][] = [];
  const band: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const at = (first.timesSeconds[i] ?? 0) / HOUR;
    const xs = all.map((s) => s.values[i] ?? 0);
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    points.push([at, mean]);
    if (xs.length > 1) {
      const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (xs.length - 1));
      const half = (T975[xs.length - 1] ?? 1.96) * (sd / Math.sqrt(xs.length));
      // The band stays within the values the replications took (no negative queue).
      band.push([at, Math.max(lo, mean - half), Math.min(hi, mean + half)]);
    }
  }
  return { name, points, band, step: false };
}

/** Two-sided 95% Student-t quantiles by degrees of freedom (1–30); 1.96 beyond. */
const T975 = [
  0, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16,
  2.145, 2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052,
  2.048, 2.045, 2.042,
];

export function timePlotOption(theme: ThemeName, lines: readonly PlotLine[]): ChartOption {
  const c = ink(theme);
  const series = lines.flatMap((line, i) => {
    const colour = c(SERIES[i % SERIES.length] ?? "series-1");
    const band =
      line.band.length > 1
        ? [
            {
              name: `${line.name}:lower`,
              type: "line",
              stack: `band${i}`,
              data: line.band.map(([x, lo]) => [x, lo]),
              lineStyle: { opacity: 0 },
              symbol: "none",
              silent: true,
              tooltip: { show: false },
            },
            {
              name: `${line.name}:band`,
              type: "line",
              stack: `band${i}`,
              data: line.band.map(([x, lo, hi]) => [x, hi - lo]),
              lineStyle: { opacity: 0 },
              areaStyle: { color: colour, opacity: 0.12 },
              symbol: "none",
              silent: true,
              tooltip: { show: false },
            },
          ]
        : [];
    return [
      ...band,
      {
        name: line.name,
        type: "line",
        ...(line.step ? { step: "end" } : {}),
        data: line.points.map(([x, y]) => [x, y]),
        lineStyle: { color: colour, width: 1.5, type: DASHES[i % DASHES.length] },
        itemStyle: { color: colour },
        symbol: "none",
      },
    ];
  });
  return {
    animationDuration: 300,
    // One line is named by the tile's title; more get a legend, each with its own dash.
    grid: { left: 44, right: 16, top: lines.length > 1 ? 28 : 16, bottom: 28 },
    legend: {
      show: lines.length > 1,
      top: 0,
      left: 0,
      itemWidth: 24,
      itemHeight: 8,
      textStyle: { color: c("text-muted"), fontSize: 11 },
      data: lines.map((l) => l.name),
    },
    tooltip: { ...tooltip(c), valueFormatter: (v: number) => fmt(v, 2) },
    xAxis: {
      type: "value",
      name: t("results.axis.modelHours"),
      nameLocation: "end",
      min: 0,
      ...axis(c),
      splitLine: { show: false },
      axisLabel: { ...axis(c).axisLabel, formatter: (v: number) => trimmed(v, 2) },
    },
    yAxis: { type: "value", scale: false, ...axis(c) },
    series,
  };
}

/** Equal-width bins over [min, max] of every value the replications recorded. */
export function bins(
  all: readonly DatasetSeries[],
  count: number,
): { readonly edges: number[]; readonly counts: number[] } {
  const values = all.flatMap((s) => s.values);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const width = hi > lo ? (hi - lo) / count : 1;
  const counts = new Array<number>(count).fill(0);
  for (const v of values) {
    const i = Math.min(count - 1, Math.floor((v - lo) / width));
    counts[i] = (counts[i] ?? 0) + 1;
  }
  return { edges: Array.from({ length: count + 1 }, (_, i) => lo + i * width), counts };
}

export function histogramOption(
  theme: ThemeName,
  name: string,
  histogram: { readonly edges: readonly number[]; readonly counts: readonly number[] },
): ChartOption {
  const c = ink(theme);
  const { edges, counts } = histogram;
  const centre = (i: number) => ((edges[i] ?? 0) + (edges[i + 1] ?? 0)) / 2;
  return {
    animationDuration: 300,
    grid: { left: 44, right: 16, top: 16, bottom: 28 },
    tooltip: { ...tooltip(c), axisPointer: { type: "shadow" } },
    // The tile's title names the values; the axis carries only their scale.
    xAxis: {
      type: "value",
      min: edges[0],
      max: edges.at(-1),
      ...axis(c),
      splitLine: { show: false },
      axisLabel: {
        ...axis(c).axisLabel,
        hideOverlap: true,
        formatter: (v: number) => fmt(v, (edges.at(-1) ?? 0) - (edges[0] ?? 0) >= 10 ? 0 : 1),
      },
    },
    yAxis: { type: "value", min: 0, ...axis(c) },
    series: [
      {
        name,
        type: "bar",
        barWidth: "95%",
        data: counts.map((n, i) => [centre(i), n]),
        itemStyle: { color: c("series-1") },
      },
    ],
  };
}

export interface BarRow {
  readonly label: string;
  readonly mean: number | null;
  /** 95% half-width; null without an interval. */
  readonly half: number | null;
  readonly unit: string;
}

/**
 * Bars of metric means. A bar's length is its mean over the largest mean of the same unit, so
 * seconds never dwarf a rate on one axis; each bar is labelled with its value.
 */
export function barOption(theme: ThemeName, rows: readonly BarRow[]): ChartOption {
  const c = ink(theme);
  const largest = new Map<string, number>();
  for (const r of rows)
    largest.set(r.unit, Math.max(largest.get(r.unit) ?? 0, Math.abs(r.mean ?? 0)));
  const length = (r: BarRow) => {
    const top = largest.get(r.unit) ?? 0;
    return r.mean === null || top === 0 ? 0 : r.mean / top;
  };
  const label = (r: BarRow) =>
    r.mean === null
      ? t("dashboards.noData")
      : `${fmt(r.mean, 2)}${r.unit ? ` ${r.unit}` : ""}${r.half === null ? "" : ` ± ${fmt(r.half, 2)}`}`;
  return {
    animationDuration: 300,
    grid: { left: 8, right: 96, top: 8, bottom: 8, containLabel: true },
    tooltip: {
      ...tooltip(c, "item"),
      formatter: (p: { dataIndex: number }) => {
        const r = rows[p.dataIndex];
        return r === undefined ? "" : `${r.label}: ${label(r)}`;
      },
    },
    xAxis: {
      type: "value",
      min: 0,
      max: 1,
      ...axis(c),
      axisLabel: { show: false },
      splitLine: { show: false },
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: rows.map((r) => r.label),
      ...axis(c),
      splitLine: { show: false },
    },
    series: [
      {
        type: "bar",
        barWidth: 14,
        data: rows.map(length),
        itemStyle: { color: c("series-1") },
        label: {
          show: true,
          position: "right",
          color: c("text-muted"),
          fontSize: 11,
          formatter: (p: { dataIndex: number }) => {
            const r = rows[p.dataIndex];
            return r === undefined ? "" : label(r);
          },
        },
      },
    ],
  };
}
