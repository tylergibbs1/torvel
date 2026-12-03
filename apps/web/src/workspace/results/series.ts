import type { ColorToken } from "@unbuilt/ui";

/** Scenario colours come only from the series ramp, so a scenario can never read as a block state. */
export type SeriesToken = Extract<ColorToken, `series-${number}`>;

/**
 * Baseline first. Each series also has its own dash so scenarios stay apart in greyscale and for
 * every colour-vision type; the ECharts `type` and the SVG `strokeDasharray` say the same thing.
 */
export const SERIES: readonly {
  token: SeriesToken;
  dash: "solid" | number[];
  svgDash: string | undefined;
}[] = [
  { token: "series-1", dash: "solid", svgDash: undefined },
  { token: "series-2", dash: [6, 3], svgDash: "6 3" },
  { token: "series-3", dash: [1.5, 2.5], svgDash: "1.5 2.5" },
  { token: "series-4", dash: [8, 3, 1.5, 3], svgDash: "8 3 1.5 3" },
];

export function seriesStyle(index: number): (typeof SERIES)[number] {
  return SERIES[index % SERIES.length] as (typeof SERIES)[number];
}
