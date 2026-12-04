import { type ColorToken, colors, STATE_TOKEN, type ThemeName } from "@torvel/ui";
import type { KpiDefinition, ScenarioResult, UtilState } from "../../data/types.ts";
import { UTIL_STATES } from "../../data/types.ts";
import { binsOf } from "../../lib/bins.ts";
import { fmt } from "../../lib/format.ts";
import { quantity } from "../../lib/quantity.ts";
import { estimate } from "../../lib/stats.ts";
import { t } from "../../locales/t.ts";
import type { ChartOption } from "./EChart.tsx";
import { type SeriesStyle, seriesStyle } from "./series.ts";

/**
 * ECharts options for Results, built from the theme's token values. Nothing here reads the DOM:
 * a chart built for "light" holds light colours however the page is styled at that moment, so a
 * theme switch can never leave a chart painted in the other theme's colours.
 */
type Ink = (token: ColorToken) => string;
const inkFor =
  (theme: ThemeName): Ink =>
  (token) =>
    colors[theme][token];

/** A scenario drawn in a chart, with the style it keeps everywhere on the page. */
export interface ChartSeries {
  readonly scenario: ScenarioResult;
  readonly label: string;
  readonly style: SeriesStyle;
}

/**
 * The scenarios a chart can draw, each with its own colour and dash. Scenarios past the palette
 * are left out rather than given a colour that is already taken; `omitted` says how many.
 */
export function chartSeries(scenarios: readonly ScenarioResult[]): {
  shown: readonly ChartSeries[];
  omitted: number;
} {
  const shown = scenarios.flatMap((scenario, i) => {
    const style = seriesStyle(i);
    return style === null ? [] : [{ scenario, label: scenario.name, style }];
  });
  return { shown, omitted: scenarios.length - shown.length };
}

/** The lowest value an axis or band for `kpi` may show: 0 for a non-negative quantity. */
export const axisFloor = (kpi: KpiDefinition): number | null =>
  kpi.domain === "nonNegative" ? 0 : null;

const clampTo = (floor: number | null) => (v: number) => (floor === null ? v : Math.max(floor, v));

function axisBase(ink: Ink) {
  return {
    axisLine: { lineStyle: { color: ink("line-strong") } },
    axisTick: { show: false },
    axisLabel: {
      color: ink("text-faint"),
      fontSize: 11,
      fontFamily: "JetBrains Mono Variable, monospace",
    },
    splitLine: { lineStyle: { color: ink("line") } },
    nameTextStyle: { color: ink("text-faint"), fontSize: 11 },
  };
}

function tooltip(ink: Ink) {
  return {
    trigger: "axis",
    backgroundColor: ink("surface-2"),
    borderColor: ink("line-strong"),
    textStyle: { color: ink("text"), fontSize: 12 },
    axisPointer: {
      lineStyle: { color: ink("line-strong") },
      shadowStyle: { color: ink("hover") },
    },
  };
}

/** A flat bar as the legend icon: the series draw no point markers, so neither does the legend. */
const LINE_ICON = "path://M0,0H24V3H0Z";

/** One scrolling row, so a long scenario list never runs into the plot or the axis name. */
const legend = (ink: Ink, series: readonly ChartSeries[]) => ({
  type: "scroll",
  top: 0,
  left: 0,
  right: 0,
  pageIconColor: ink("text-muted"),
  pageIconInactiveColor: ink("line-strong"),
  pageTextStyle: { color: ink("text-faint"), fontSize: 11 },
  itemWidth: 20,
  itemHeight: 3,
  icon: LINE_ICON,
  textStyle: { color: ink("text-muted"), fontSize: 11 },
  data: series.map((s) => s.label),
});

/** Fill pattern per state, painted in the card colour over the state fill. Busy stays solid. */
function stateDecal(state: UtilState, ink: Ink) {
  const color = ink("surface-1");
  switch (state) {
    case "busy":
      return undefined;
    case "blocked":
      return {
        color,
        symbol: "rect",
        dashArrayX: [1, 0],
        dashArrayY: [2, 3],
        rotation: Math.PI / 4,
      };
    case "starved":
      return { color, symbol: "circle", symbolSize: 0.6, dashArrayX: [[3, 3]], dashArrayY: [3, 1] };
    case "down":
      return {
        color,
        symbol: "rect",
        dashArrayX: [1, 0],
        dashArrayY: [1.5, 2.5],
        rotation: -Math.PI / 4,
      };
    case "offShift":
      return { color, symbol: "rect", dashArrayX: [1, 0], dashArrayY: [1, 4] };
    case "setup":
      return {
        color,
        symbol: "rect",
        dashArrayX: [1, 0],
        dashArrayY: [3, 1],
        rotation: Math.PI / 2,
      };
  }
}

export function utilizationOption(theme: ThemeName, s: ScenarioResult): ChartOption {
  const ink = inkFor(theme);
  const percent = (v: number) => quantity(v * 100, "%", 0);
  return {
    animationDuration: 300,
    grid: { left: 84, right: 12, top: 8, bottom: 24 },
    tooltip: {
      ...tooltip(ink),
      axisPointer: { type: "shadow" },
      valueFormatter: (v: number) => quantity(v * 100, "%", 1),
    },
    xAxis: {
      type: "value",
      min: 0,
      max: 1,
      ...axisBase(ink),
      axisLabel: { ...axisBase(ink).axisLabel, formatter: percent },
    },
    yAxis: {
      type: "category",
      data: s.utilizationByBlock.map((b) => b.block),
      ...axisBase(ink),
      axisLabel: { color: ink("text-muted"), fontSize: 12 },
    },
    series: [
      ...UTIL_STATES.map((st) => ({
        name: t(`state.${st}`),
        type: "bar",
        stack: "state",
        barWidth: 14,
        itemStyle: { color: ink(STATE_TOKEN[st]), borderRadius: 0, decal: stateDecal(st, ink) },
        emphasis: { focus: "series" },
        data: s.utilizationByBlock.map((b) => b[st]),
      })),
      // Idle is the rest of the window: drawn hollow, like its ring in StatusDot, so every bar
      // reaches 100% and the gap is named rather than left for the reader to guess.
      {
        name: t("state.idle"),
        type: "bar",
        stack: "state",
        barWidth: 14,
        itemStyle: {
          color: "transparent",
          borderColor: ink(STATE_TOKEN.idle),
          borderWidth: 1,
          borderRadius: 0,
        },
        emphasis: { focus: "series" },
        data: s.utilizationByBlock.map((b) =>
          Math.max(0, 1 - UTIL_STATES.reduce((sum, st) => sum + b[st], 0)),
        ),
      },
    ],
  };
}

/** Mean WIP over model time with its 95% band; axis and band never go below the KPI's floor. */
export function wipOption(
  theme: ThemeName,
  series: readonly ChartSeries[],
  kpi: KpiDefinition,
): ChartOption {
  const ink = inkFor(theme);
  const floor = axisFloor(kpi);
  const clamp = clampTo(floor);
  return {
    animationDuration: 300,
    grid: { left: 44, right: 16, top: PLOT_TOP, bottom: 28 },
    legend: legend(ink, series),
    tooltip: {
      ...tooltip(ink),
      valueFormatter: (v: number) => quantity(v, kpi.unit, kpi.decimals),
    },
    xAxis: {
      type: "value",
      name: t("results.axis.modelHours"),
      nameLocation: "end",
      ...axisBase(ink),
      splitLine: { show: false },
      axisLabel: { ...axisBase(ink).axisLabel, formatter: (v: number) => fmt(v, 0) },
    },
    yAxis: {
      type: "value",
      ...(floor === null ? {} : { min: floor }),
      name: kpi.unit,
      nameLocation: "end",
      ...axisBase(ink),
    },
    series: series.flatMap(({ scenario: s, label, style }, i) => {
      const color = ink(style.token);
      const lo = s.wipSeries.map((p) => clamp(p.lo));
      return [
        {
          name: `${label} lo`,
          type: "line",
          stack: `band${i}`,
          data: s.wipSeries.map((p, j) => [p.t, lo[j]]),
          lineStyle: { opacity: 0 },
          symbol: "none",
          silent: true,
          tooltip: { show: false },
        },
        {
          name: `${label} band`,
          type: "line",
          stack: `band${i}`,
          data: s.wipSeries.map((p, j) => [p.t, clamp(p.hi) - (lo[j] ?? 0)]),
          lineStyle: { opacity: 0 },
          areaStyle: { color, opacity: 0.1 },
          symbol: "none",
          silent: true,
          tooltip: { show: false },
        },
        {
          name: label,
          type: "line",
          data: s.wipSeries.map((p) => [p.t, clamp(p.mean)]),
          symbol: "none",
          lineStyle: { width: 1.5, color, type: style.dash },
          itemStyle: { color },
        },
      ];
    }),
  };
}

/** Height of one scenario's interval row under the replication-means histogram. */
export const INTERVAL_ROW_PX = 14;
const HISTOGRAM_PX = 150;
/** Room above a plot for the legend row and the y-axis name under it. */
const PLOT_TOP = 56;

/** Pixel height the replication-means chart needs for `n` scenarios. */
export const replicationMeansHeight = (n: number): number =>
  PLOT_TOP + HISTOGRAM_PX + 28 + n * INTERVAL_ROW_PX + 24;

/**
 * How `kpi`'s replication means are spread, per scenario: one value per replication (not per
 * entity), on shared bins sized from the data. Under the histogram, each scenario's mean and
 * 95% interval as a bar on the same axis, so a wide interval never washes over the bins.
 */
export function replicationMeansOption(
  theme: ThemeName,
  series: readonly ChartSeries[],
  kpi: KpiDefinition,
): ChartOption | null {
  const ink = inkFor(theme);
  const values = (s: ScenarioResult) => s.values[kpi.key].filter(Number.isFinite);
  const floor = axisFloor(kpi);
  const bins = binsOf(
    series.flatMap((s) => values(s.scenario)),
    floor,
  );
  if (bins === null) return null;
  const { edges } = bins;
  const first = edges[0] ?? 0;
  const last = edges[edges.length - 1] ?? first;
  const width = (edges[1] ?? first) - first;
  const countIn = (xs: readonly number[]) =>
    edges
      .slice(0, -1)
      .map(
        (e, i) =>
          xs.filter((x) => x >= e && (x < e + width || (i === edges.length - 2 && x <= last)))
            .length,
      );
  const intervalTop = PLOT_TOP + HISTOGRAM_PX + 28;
  const valueAxis = {
    type: "value",
    min: first,
    max: last,
    ...axisBase(ink),
    splitLine: { show: false },
  };
  const histogram = series.map(({ scenario: s, label, style }) => {
    const color = ink(style.token);
    const counts = countIn(values(s));
    // Each point sits on a bin's left edge and the step runs right to the next edge, so a
    // step spans exactly its bin; the last point closes the final bin at its right edge.
    return {
      name: label,
      type: "line",
      step: "end",
      symbol: "none",
      data: [...counts.map((c, i) => [edges[i] ?? 0, c]), [last, counts[counts.length - 1] ?? 0]],
      lineStyle: { width: 1.5, color, type: style.dash },
      itemStyle: { color },
    };
  });
  const intervals = series.map(({ scenario: s, label, style }) => {
    const color = ink(style.token);
    const e = estimate(values(s));
    const clamp = (v: number) => Math.min(last, Math.max(first, v));
    const lo = e.half === null ? e.mean : clamp(e.mean - e.half);
    const hi = e.half === null ? e.mean : clamp(e.mean + e.half);
    return {
      name: label,
      type: "line",
      xAxisIndex: 1,
      yAxisIndex: 1,
      symbol: "none",
      lineStyle: { width: 2, color },
      itemStyle: { color },
      tooltip: {
        formatter: () =>
          t("results.means.interval", {
            name: label,
            mean: quantity(e.mean, kpi.unit, kpi.decimals),
            half: e.half === null ? "—" : quantity(e.half, kpi.unit, kpi.decimals),
          }),
      },
      data: [
        [lo, label],
        { value: [e.mean, label], symbol: "rect", symbolSize: [2, 10] },
        [hi, label],
      ],
    };
  });
  return {
    animationDuration: 300,
    grid: [
      { left: 44, right: 16, top: PLOT_TOP, height: HISTOGRAM_PX },
      { left: 44, right: 16, top: intervalTop, height: series.length * INTERVAL_ROW_PX },
    ],
    legend: legend(ink, series),
    tooltip: {
      ...tooltip(ink),
      trigger: "item",
      formatter: (p: { seriesName: string; data: readonly [number, number] }) =>
        t("results.means.tooltip", {
          name: p.seriesName,
          count: p.data[1],
          from: quantity(p.data[0], kpi.unit, kpi.decimals),
          to: quantity(p.data[0] + width, kpi.unit, kpi.decimals),
        }),
    },
    xAxis: [
      { ...valueAxis, gridIndex: 0, axisLabel: { show: false } },
      { ...valueAxis, gridIndex: 1, name: kpi.unit, nameLocation: "end" },
    ],
    yAxis: [
      {
        type: "value",
        gridIndex: 0,
        min: 0,
        minInterval: 1,
        name: t("results.axis.replications"),
        nameLocation: "end",
        ...axisBase(ink),
      },
      {
        type: "category",
        gridIndex: 1,
        inverse: true,
        data: series.map((s) => s.label),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { show: false },
        splitLine: { show: false },
      },
    ],
    series: [...histogram, ...intervals],
  };
}
