import type { ExperimentProgress, ExperimentStatus } from "../../data/types.ts";

/**
 * Most ticks a progress meter draws. Contracts allow 10 000 replications per scenario, so a meter
 * shows buckets of replications, never one element per replication.
 */
export const MAX_TICKS = 40;

/**
 * Fill (0…1) of each tick for `done` of `total` replications, finished in order: full ticks, at
 * most one partial tick, then empty ones. One tick per replication up to `max`, else buckets.
 */
export function ticks(done: number, total: number, max = MAX_TICKS): number[] {
  if (total <= 0) return [];
  const count = Math.min(total, max);
  const filled = (Math.max(0, Math.min(total, done)) / total) * count;
  return Array.from({ length: count }, (_, i) => Math.max(0, Math.min(1, filled - i)));
}

/** Replications finished before the ETA is worth showing (one or two are mostly start-up). */
export const ETA_MIN_SAMPLES = 3;

export interface Timing {
  readonly elapsedMs: number;
  /** Null until ETA_MIN_SAMPLES replications finished, and once nothing is left to run. */
  readonly remainingMs: number | null;
}

/**
 * Elapsed time, and the remaining time at the rate replications have finished so far. The rate
 * already reflects how many run at once, so the worker count is not needed.
 */
export function timing(p: ExperimentProgress, now: number): Timing | null {
  switch (p.status) {
    case "idle":
      return null;
    case "starting":
    case "summarizing":
      return { elapsedMs: now - p.startedAt, remainingMs: null };
    case "running": {
      const elapsedMs = now - p.startedAt;
      const left = p.total - p.completed;
      const remainingMs =
        p.completed >= ETA_MIN_SAMPLES && left > 0 ? (elapsedMs / p.completed) * left : null;
      return { elapsedMs, remainingMs };
    }
    case "completed":
    case "cancelled":
    case "failed":
      return { elapsedMs: p.finishedAt - p.startedAt, remainingMs: null };
  }
}

/** A wall-clock span as people say it: "45 s", "3 min 05 s", "1 h 12 min". */
export function formatSpan(ms: number): string {
  if (ms < 500) return "< 1 s";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, "0")} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/** The statuses in which a job holds the settings it started with: the one definition. */
const IN_FLIGHT: { readonly [S in ExperimentStatus]: boolean } = {
  idle: false,
  starting: true,
  running: true,
  summarizing: true,
  completed: false,
  cancelled: false,
  failed: false,
};

/** True while the job holds the settings it started with: they cannot change under it. */
export const experimentInFlight = (p: ExperimentProgress): boolean => IN_FLIGHT[p.status];
