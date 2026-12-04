import { type ColorToken, colors, type ThemeName } from "@torvel/ui";
import { fmt } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import type { ChartOption } from "./EChart.tsx";

/**
 * Chart options for run analysis: a time plot of a time-weighted series with its 95% band and the
 * suggested warm-up, and a histogram of per-entity times. Shapes mirror the outputs of the
 * results.series and results.distribution commands; colours come from the theme's tokens.
 */

export interface SeriesPoint {
  readonly timeSeconds: number;
  readonly mean: number;
  readonly ci95: { readonly lower: number; readonly upper: number } | null;
}

export interface SeriesData {
  readonly label: string;
  readonly points: readonly SeriesPoint[];
  readonly warmup: { readonly suggestedSeconds: number; readonly reliable: boolean } | null;
}

export interface DistributionData {
  readonly label: string;
  readonly histogram: { readonly edges: readonly number[]; readonly counts: readonly number[] };
  readonly percentiles: readonly { readonly p: number; readonly pooled: number }[];
}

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

function tooltip(c: (token: ColorToken) => string) {
  return {
    trigger: "axis",
    backgroundColor: c("surface-2"),
    borderColor: c("line-strong"),
    textStyle: { color: c("text"), fontSize: 12 },
  };
}

const HOUR = 3600;

export function seriesOption(theme: ThemeName, data: SeriesData): ChartOption {
  const c = ink(theme);
  const hours = (s: number) => s / HOUR;
  const band = data.points.map((p) => p.ci95);
  const lower = band.map((b, i) => [hours(data.points[i]?.timeSeconds ?? 0), b?.lower ?? null]);
  const width = band.map((b, i) => [
    hours(data.points[i]?.timeSeconds ?? 0),
    b === null ? null : b.upper - b.lower,
  ]);
  return {
    animationDuration: 300,
    grid: { left: 44, right: 16, top: 16, bottom: 28 },
    tooltip: { ...tooltip(c), valueFormatter: (v: number) => fmt(v, 2) },
    xAxis: {
      type: "value",
      name: t("results.axis.modelHours"),
      nameLocation: "end",
      ...axis(c),
      splitLine: { show: false },
      axisLabel: { ...axis(c).axisLabel, formatter: (v: number) => fmt(v, 0) },
    },
    yAxis: { type: "value", min: 0, ...axis(c) },
    series: [
      {
        name: "lower",
        type: "line",
        stack: "band",
        data: lower,
        lineStyle: { opacity: 0 },
        symbol: "none",
        silent: true,
        tooltip: { show: false },
      },
      {
        name: t("analysis.band"),
        type: "line",
        stack: "band",
        data: width,
        lineStyle: { opacity: 0 },
        areaStyle: { color: c("series-1"), opacity: 0.15 },
        symbol: "none",
        silent: true,
        tooltip: { show: false },
      },
      {
        name: data.label,
        type: "line",
        step: "start",
        data: data.points.map((p) => [hours(p.timeSeconds), p.mean]),
        lineStyle: { color: c("series-1"), width: 1.5 },
        itemStyle: { color: c("series-1") },
        symbol: "none",
        ...(data.warmup === null
          ? {}
          : {
              markLine: {
                symbol: "none",
                silent: true,
                lineStyle: { color: c("text-muted"), type: [4, 3] },
                label: { color: c("text-muted"), fontSize: 11, formatter: t("analysis.warmup") },
                data: [{ xAxis: hours(data.warmup.suggestedSeconds) }],
              },
            }),
      },
    ],
  };
}

export function histogramOption(theme: ThemeName, data: DistributionData): ChartOption {
  const c = ink(theme);
  const { edges, counts } = data.histogram;
  const centre = (i: number) => ((edges[i] ?? 0) + (edges[i + 1] ?? 0)) / 2;
  const width = (edges[1] ?? 1) - (edges[0] ?? 0);
  return {
    animationDuration: 300,
    grid: { left: 44, right: 16, top: 16, bottom: 28 },
    tooltip: { ...tooltip(c), axisPointer: { type: "shadow" } },
    xAxis: {
      type: "value",
      name: t("analysis.seconds"),
      nameLocation: "end",
      min: edges[0],
      max: edges.at(-1),
      ...axis(c),
      splitLine: { show: false },
      axisLabel: { ...axis(c).axisLabel, formatter: (v: number) => fmt(v, 0) },
    },
    yAxis: { type: "value", min: 0, ...axis(c) },
    series: [
      {
        name: data.label,
        type: "bar",
        barWidth: "95%",
        data: counts.map((n, i) => [centre(i), n]),
        itemStyle: { color: c("series-1") },
        markLine: {
          symbol: "none",
          silent: true,
          lineStyle: { color: c("text-muted"), type: [4, 3] },
          label: { color: c("text-muted"), fontSize: 11 },
          data: data.percentiles.map((p) => ({
            xAxis: p.pooled,
            label: { formatter: t("analysis.percentileMark", { p: fmt(p.p * 100, 0) }) },
          })),
        },
      },
    ],
    // Bars sit at bin centres; the bin width keeps neighbouring bars from overlapping.
    barCategoryGap: width > 0 ? "5%" : "0%",
  };
}
