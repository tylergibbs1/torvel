import type { ColorToken } from "@torvel/ui";

/** Scenario colours come only from the series ramp, so a scenario can never read as a block state. */
export type SeriesToken = Extract<ColorToken, `series-${number}`>;

export interface SeriesStyle {
  readonly token: SeriesToken;
  /** ECharts line `type`. */
  readonly dash: "solid" | readonly number[];
  /** The same dash as an SVG `strokeDasharray`. */
  readonly svgDash: string | undefined;
}

/**
 * Index 0 is the baseline's and is never handed to another scenario. Every entry has its own
 * colour and its own dash, so scenarios stay apart in greyscale and for every colour-vision type.
 */
export const SERIES: readonly SeriesStyle[] = [
  { token: "series-1", dash: "solid", svgDash: undefined },
  { token: "series-2", dash: [6, 3], svgDash: "6 3" },
  { token: "series-3", dash: [1.5, 2.5], svgDash: "1.5 2.5" },
  { token: "series-4", dash: [8, 3, 1.5, 3], svgDash: "8 3 1.5 3" },
  { token: "series-5", dash: [3, 3], svgDash: "3 3" },
  { token: "series-6", dash: [12, 4], svgDash: "12 4" },
  { token: "series-7", dash: [4, 2, 1, 2, 1, 2], svgDash: "4 2 1 2 1 2" },
  { token: "series-8", dash: [10, 2, 3, 2], svgDash: "10 2 3 2" },
];

/**
 * The style of the scenario at `index` (0 = baseline), or null past the palette: there is no
 * wrap-around, so a ninth scenario can never wear the baseline's colour. Callers must say what
 * they do with the rest (leave it out of a chart and say so, or label it directly).
 */
export function seriesStyle(index: number): SeriesStyle | null {
  return SERIES[index] ?? null;
}
