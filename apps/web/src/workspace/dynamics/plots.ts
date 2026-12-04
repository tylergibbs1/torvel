import { type ColorToken, colors, type ThemeName } from "@torvel/ui";
import type { ChartOption } from "../results/EChart.tsx";
import { SERIES } from "../results/series.ts";

/** One line of a time plot: a stock's value, or how many agents are in a state. */
export interface PlotLine {
  readonly name: string;
  readonly values: readonly number[];
}

/**
 * The lines a plot can tell apart: the series palette has eight colour-and-dash pairs, so a
 * ninth line would repeat one. The rest are listed under the plot instead of drawn.
 */
export const MAX_LINES = SERIES.length;

/** Line chart of values over model time, coloured and dashed from the series palette. */
export function timePlotOption(
  theme: ThemeName,
  times: readonly number[],
  lines: readonly PlotLine[],
  timeLabel: string,
): ChartOption {
  const ink = (token: ColorToken) => colors[theme][token];
  const axis = {
    axisLine: { lineStyle: { color: ink("line-strong") } },
    axisTick: { show: false },
    axisLabel: { color: ink("text-faint"), fontSize: 11 },
    splitLine: { lineStyle: { color: ink("line") } },
    nameTextStyle: { color: ink("text-faint"), fontSize: 11 },
  };
  const drawn = lines.slice(0, MAX_LINES);
  return {
    animationDuration: 300,
    grid: { left: 52, right: 16, top: 36, bottom: 28 },
    legend: {
      type: "scroll",
      top: 0,
      left: 0,
      textStyle: { color: ink("text-muted"), fontSize: 11 },
      data: drawn.map((l) => l.name),
    },
    tooltip: {
      trigger: "axis",
      backgroundColor: ink("surface-2"),
      borderColor: ink("line-strong"),
      textStyle: { color: ink("text"), fontSize: 12 },
    },
    xAxis: {
      type: "value",
      name: timeLabel,
      nameLocation: "end",
      ...axis,
      splitLine: { show: false },
    },
    yAxis: { type: "value", ...axis },
    series: drawn.map((line, i) => {
      const style = SERIES[i] ?? SERIES[0];
      const color = style ? ink(style.token) : ink("text");
      return {
        name: line.name,
        type: "line",
        symbol: "none",
        data: line.values.map((v, j) => [times[j], v]),
        lineStyle: { width: 1.5, color, type: style?.dash ?? "solid" },
        itemStyle: { color },
      };
    }),
  };
}
