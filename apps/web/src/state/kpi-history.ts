import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { HistoryView } from "../data/history/history-feed.ts";
import {
  EMPTY_TREND,
  type KpiTrend,
  kpiTrend,
  type TrendKpi,
} from "../data/history/run-history.ts";
import type { Unsubscribe, WorkspaceSource } from "../data/source.ts";
import { latestThrottle } from "../lib/throttle.ts";

export { TREND_KPIS, type TrendKpi } from "../data/history/run-history.ts";

/**
 * The run's recorded history and the KPI trends computed from it, for React.
 * Trends are exact aggregates of the whole run so far in TREND_BUCKETS equal
 * buckets of model time, recomputed at most every READOUT_MS.
 */
interface HistoryState {
  readonly view: HistoryView;
  readonly trend: KpiTrend;
}

export const TREND_BUCKETS = 120;
const READOUT_MS = 125;

const historyStore = createStore<HistoryState>()(() => ({
  view: { history: null, version: 0 },
  trend: EMPTY_TREND,
}));

/** The state a history view shows: its trend, or the empty one with no history. */
export function historyState(view: HistoryView): HistoryState {
  return {
    view,
    trend: view.history === null ? EMPTY_TREND : kpiTrend(view.history, TREND_BUCKETS),
  };
}

/** Connects a source's history to the store. Call once. */
export function connectHistoryStream(
  stream: Pick<WorkspaceSource, "subscribeHistory">,
): Unsubscribe {
  const readouts = latestThrottle<HistoryView>(READOUT_MS, (view) => {
    historyStore.setState(historyState(view), true);
  });
  const off = stream.subscribeHistory((view) =>
    readouts.push(view, { urgent: view.history === null }),
  );
  return () => {
    off();
    readouts.cancel();
  };
}

/** One KPI per bucket of model time, oldest first; a stable array between readouts. */
export const useKpiTrend = (kpi: TrendKpi): readonly number[] =>
  useStore(historyStore, (s) => s.trend.series[kpi]);

/** The recorded history now, outside React (timeline commands read it to step between changes). */
export const runHistoryView = (): HistoryView => historyStore.getState().view;

/** Calls `listener` whenever the run's history is cleared: a new run (or none) begins. */
export function onHistoryCleared(listener: () => void): Unsubscribe {
  return historyStore.subscribe((s, prev) => {
    if (s.view.history === null && prev.view.history !== null) listener();
  });
}

/** The recorded history (changes identity with `version`); for the run timeline. */
export const useRunHistory = (): HistoryView => useStore(historyStore, (s) => s.view);
