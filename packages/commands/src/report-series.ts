import type { DashboardItemInput, DatasetSeries, Model } from "@torvel/contracts";
import { estimate } from "@torvel/experiments";
import { type Frame, fixedScale, frame, type Scale, scale } from "./report-svg.ts";
import type { RunRecord } from "./results.ts";

/** A dataset across replications: interval samples line up, so mean and band; change samples do not. */
export interface Line {
  readonly name: string;
  readonly times: readonly number[];
  readonly mean: readonly number[];
  readonly band: readonly ({ lower: number; upper: number } | null)[];
  readonly step: boolean;
}

export function lineOf(name: string, all: readonly DatasetSeries[]): Line {
  const first = all[0] as DatasetSeries;
  if (first.sampling === "change") {
    return { name, times: first.timesSeconds, mean: first.values, band: [], step: true };
  }
  const n = Math.min(...all.map((s) => s.values.length));
  const bands = Array.from({ length: n }, (_, i) =>
    estimate(all.map((s) => s.values[i] as number)),
  );
  // A t interval from few replications can reach values the dataset never takes (a negative
  // queue); the band is drawn within the range the replications recorded.
  const seen = all.flatMap((s) => s.values);
  const lo = Math.min(...seen);
  const hi = Math.max(...seen);
  const clip = (v: number) => Math.min(hi, Math.max(lo, v));
  return {
    name,
    times: first.timesSeconds.slice(0, n),
    mean: bands.map((e) => (e.kind === "empty" ? 0 : e.mean)),
    band: bands.map((e) =>
      e.kind === "interval" ? { lower: clip(e.ci.lower), upper: clip(e.ci.upper) } : null,
    ),
    step: false,
  };
}

/** Each replication's recording of a dataset, in replication order. */
export const recorded = (run: RunRecord, id: string): DatasetSeries[] =>
  run.replications.flatMap((r) => {
    const s = (r.datasets as Readonly<Record<string, DatasetSeries>> | undefined)?.[id];
    return s === undefined ? [] : [s];
  });

export const datasetName = (model: Model, id: string): string =>
  model.datasets?.find((d) => d.id === id)?.name ?? id;

/**
 * The value in force at `t` of points `(times, values)`: the last at or before it, 0 before the
 * first. Recorded values hold until the next one, sampled on change or on an interval alike.
 */
export function valueAt(times: readonly number[], values: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((times[mid] as number) <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo === 0 ? 0 : (values[lo - 1] as number);
}

/** Every instant any of the lines has a point at, ascending. */
export const unionTimes = (lines: readonly { times: readonly number[] }[]): number[] =>
  [...new Set(lines.flatMap((l) => l.times))].sort((a, b) => a - b);

export type Axes = NonNullable<DashboardItemInput["axes"]>;

/** The plot frame: room above the plot for a y title when there is one. */
export const plotFrame = (width: number, axes: Axes | undefined): Frame =>
  axes?.yTitle === undefined ? frame(width) : { ...frame(width), h: 212, top: 22 };

/** The y scale: the item's fixed range where it sets one, else round ticks around the values. */
export function yScale(values: readonly number[], f: Frame, axes: Axes | undefined): Scale {
  const lo = axes?.yMin ?? Math.min(0, ...values);
  const top = axes?.yMax ?? Math.max(...values, 1e-9);
  const hi = top > lo ? top : lo + 1;
  return axes?.yMin !== undefined || axes?.yMax !== undefined
    ? fixedScale(lo, hi, f.h - f.bottom, f.top)
    : scale(lo, hi, f.h - f.bottom, f.top);
}
