import {
  type DatasetSeries,
  type Estimate,
  type HistoryDataset,
  metricKey,
  type RunHistory,
  STATISTIC_METRICS,
  type StatisticId,
  type StatisticResult,
  statisticHas,
  statisticValue,
} from "@torvel/contracts";
import { useEffect, useState } from "react";
import type { RunAnalysis } from "../../../data/analysis.ts";
import type { RunFrame } from "../../../data/types.ts";
import { latestSample } from "../../../state/frame-bus.ts";
import { onHistoryCleared, runHistoryView } from "../../../state/kpi-history.ts";
import { onPlayhead, playheadMs } from "../../timeline/timeline-store.ts";

// The run under way as dashboards draw it: its datasets from the run's history up to the
// timeline's playhead, and its figures from the frame at the playhead. No clock of its own: it
// moves when the timeline's playhead does (each drawn frame, each scrub and seek).

export const LIVE_RUN = "live";

/** Points at or before `atMs`, as one replication's series. */
function seriesUpTo(d: HistoryDataset, atMs: number): DatasetSeries {
  let n = 0;
  while (n < d.t.length && (d.t[n] as number) <= atMs) n++;
  const values = d.v.slice(0, n);
  return {
    sampling: d.sampling,
    unit: d.unit,
    timesSeconds: d.t.slice(0, n).map((ms) => ms / 1000),
    values,
    stride: 1,
    samples: n,
    final: values.at(-1) ?? 0,
  };
}

const sofar = (mean: number): Estimate => ({
  kind: "insufficient",
  n: 1,
  mean,
  reason: "the run so far",
});

/**
 * The run so far at `atMs`; null without a run. Datasets are cut at the playhead; user
 * statistics and the counts come from the frame drawn there.
 */
export function liveAnalysis(
  history: Readonly<RunHistory> | null,
  frame: RunFrame | null,
  atMs: number | null,
): RunAnalysis | null {
  if (frame === null) return null;
  const at = atMs ?? frame.time * 1000;
  const datasets: Record<string, readonly DatasetSeries[]> = {};
  for (const [id, d] of Object.entries(history?.datasets ?? {}) as [string, HistoryDataset][])
    datasets[id] = [seriesUpTo(d, at)];
  const system = (metric: "throughputPerHour" | "completions" | "arrivals") =>
    metricKey({ scope: "system", metric });
  const metrics: Record<string, Estimate> = {
    [system("throughputPerHour")]: sofar(frame.kpis.throughputPerHour),
    [system("completions")]: sofar(frame.kpis.completed),
    [system("arrivals")]: sofar(frame.kpis.arrived),
  };
  const statisticUnits: Record<string, string> = {};
  for (const [id, r] of Object.entries(frame.statistics ?? {}) as [string, StatisticResult][]) {
    statisticUnits[id] = r.unit;
    for (const metric of STATISTIC_METRICS) {
      if (!statisticHas(r.kind, metric)) continue;
      const v = statisticValue(r, metric);
      const key = metricKey({ scope: "statistic", statisticId: id as StatisticId, metric });
      if (v !== null) metrics[key] = sofar(v);
    }
  }
  return {
    runId: LIVE_RUN,
    scenario: "",
    replications: 1,
    metrics,
    datasets,
    statisticUnits,
    live: { atSeconds: at / 1000, horizonSeconds: frame.horizon },
  };
}

/** What changes what the tiles show: points drawn per dataset, each figure, the minute. */
function signature(a: RunAnalysis | null): string {
  if (a === null) return "";
  const points = Object.entries(a.datasets).map(([id, s]) => `${id}:${s[0]?.samples ?? 0}`);
  const figures = Object.entries(a.metrics).map(
    ([k, e]) => `${k}:${e.kind === "empty" ? "" : e.mean}`,
  );
  return `${Math.floor((a.live?.atSeconds ?? 0) / 60)}|${points.join(",")}|${figures.join(",")}`;
}

/** Fewest milliseconds between redraws of the tiles while the playhead moves. */
const REDRAW_MS = 200;

/** The run under way at the timeline's playhead, kept current while `on`. */
export function useLiveRun(on: boolean): RunAnalysis | null {
  const [run, setRun] = useState<RunAnalysis | null>(null);
  useEffect(() => {
    if (!on) return;
    let shown = "";
    let timer = 0;
    const update = () => {
      timer = 0;
      const next = liveAnalysis(runHistoryView().history, latestSample().frame, playheadMs());
      const key = signature(next);
      if (key === shown) return;
      shown = key;
      setRun(next);
    };
    update();
    const later = () => {
      if (timer === 0) timer = window.setTimeout(update, REDRAW_MS);
    };
    const offPlayhead = onPlayhead(later);
    const offCleared = onHistoryCleared(later);
    return () => {
      offPlayhead();
      offCleared();
      window.clearTimeout(timer);
    };
  }, [on]);
  return on ? run : null;
}
