import type { Model } from "@torvel/contracts";
import {
  type Axes,
  datasetName,
  lineOf,
  plotFrame,
  recorded,
  unionTimes,
  valueAt,
  yScale,
} from "./report-series.ts";
import { at, axes, colourOf, dashOf, hours, legend, note, scale, svg } from "./report-svg.ts";
import type { RunRecord } from "./results.ts";

// Stacked areas and scatter plots of a run's datasets in its HTML report.

/**
 * Datasets stacked over time: at every instant any of them changes, each holds its value since
 * its last point (the mean across replications for interval samples), so the top edge is their
 * sum. Each layer has its series colour and its top edge its dash.
 */
export function stacked(
  run: RunRecord,
  model: Model,
  ids: readonly string[],
  width: number,
  axesOf?: Axes,
): string {
  const lines = ids.flatMap((id) => {
    const all = recorded(run, id);
    return all.length === 0 ? [] : [lineOf(datasetName(model, id), all)];
  });
  if (lines.length === 0) return note(`This run recorded none of: ${ids.join(", ")}.`);
  const times = unionTimes(lines);
  // tops[i][k]: the top of layer i at times[k].
  const tops: number[][] = [];
  lines.forEach((l, i) => {
    const below = tops[i - 1];
    tops.push(times.map((t, k) => (below?.[k] ?? 0) + valueAt(l.times, l.mean, t)));
  });
  const f = plotFrame(width, axesOf);
  const end = Math.max(...times, 1e-9);
  const x = scale(0, hours(end), f.left, f.w - f.right);
  const y = yScale(tops.at(-1) ?? [0], f, axesOf);
  const stepped = (row: readonly number[]) =>
    times.flatMap((t, k) => {
      const px = at(x.at(hours(t)));
      const next = times[k + 1];
      const to = next === undefined ? px : at(x.at(hours(next)));
      return [`${px},${at(y.at(row[k] as number))}`, `${to},${at(y.at(row[k] as number))}`];
    });
  const body = tops.map((row, i) => {
    const top = stepped(row);
    const base = (tops[i - 1] ?? times.map(() => 0)).slice();
    const bottom = stepped(base).reverse();
    return `<polygon fill="${colourOf(i)}" fill-opacity="0.3" points="${[...top, ...bottom].join(" ")}"/><polyline fill="none" stroke="${colourOf(i)}" stroke-width="1.5"${dashOf(i)} points="${top.join(" ")}"/>`;
  });
  const names = lines.map((l) => l.name);
  const frameMarkup = axes(f, x, y, axesOf?.xTitle ?? "hours", axesOf?.yTitle);
  const label = `Stacked time plot of ${names.join(", ")}`;
  const how = lines.some((l) => l.step)
    ? "Layers sampled on change are replication 1, as recorded; the others are means across replications."
    : "Each layer is the mean across replications; the top edge is their sum.";
  return `${legend(names)}${svg(f, label, frameMarkup + body.join(""))}${note(how)}`;
}

/**
 * One dataset against another: a point for each instant either has a point at, both read as
 * the value in force then, from every replication.
 */
export function scatter(
  run: RunRecord,
  model: Model,
  xId: string,
  yId: string,
  width: number,
  axesOf?: Axes,
): string {
  const xs = recorded(run, xId);
  const ys = recorded(run, yId);
  const xName = datasetName(model, xId);
  const yName = datasetName(model, yId);
  if (xs.length === 0 || ys.length === 0)
    return note(`This run did not record both ${xName} and ${yName}.`);
  const pairs = xs.flatMap((a, r) => {
    const b = ys[r];
    if (b === undefined) return [];
    const at2 = unionTimes([{ times: a.timesSeconds }, { times: b.timesSeconds }]);
    return at2.map(
      (t) => [valueAt(a.timesSeconds, a.values, t), valueAt(b.timesSeconds, b.values, t)] as const,
    );
  });
  // The y dataset names the vertical axis unless the item titles it.
  const ax: Axes = { ...axesOf, yTitle: axesOf?.yTitle ?? yName };
  const f = plotFrame(width, ax);
  const xv = pairs.map(([v]) => v);
  const x = scale(Math.min(0, ...xv), Math.max(...xv, 1e-9), f.left, f.w - f.right);
  const y = yScale(
    pairs.map(([, v]) => v),
    f,
    ax,
  );
  const dots = pairs
    .map(
      ([a, b]) =>
        `<circle cx="${at(x.at(a))}" cy="${at(y.at(b))}" r="2" fill="${colourOf(0)}" fill-opacity="0.5"/>`,
    )
    .join("");
  const frameMarkup = axes(f, x, y, ax.xTitle ?? xName, ax.yTitle);
  const caption = `${pairs.length} points from ${Math.min(xs.length, ys.length)} replication(s): each is ${yName} against ${xName} at one instant.`;
  return `${svg(f, `${yName} against ${xName}`, frameMarkup + dots)}${note(caption)}`;
}
