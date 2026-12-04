import type { ExperimentProgress, ExperimentStatus, RunStatus } from "./types.ts";

/**
 * The named sets of run and experiment statuses, each an exhaustive table: a new status fails to
 * compile until every set says where it belongs. Ask these instead of writing
 * `status === "running" || …` by hand; hand-written copies drift (one left out "starting", and
 * Step restarted a run that was still starting). apps/web/test/implicit-state.test.ts guards it.
 */
interface RunTraits {
  /** The run can still change. */
  readonly live: boolean;
  /** It ended: finished, stopped or failed. */
  readonly ended: boolean;
  /** The playhead can move along it. */
  readonly seekable: boolean;
  /** It recorded something to look at, even if it can no longer move. */
  readonly recorded: boolean;
}

const RUN: { readonly [S in RunStatus]: RunTraits } = {
  ready: { live: false, ended: false, seekable: false, recorded: false },
  starting: { live: true, ended: false, seekable: false, recorded: false },
  running: { live: true, ended: false, seekable: true, recorded: true },
  paused: { live: true, ended: false, seekable: true, recorded: true },
  completed: { live: false, ended: true, seekable: true, recorded: true },
  cancelled: { live: false, ended: true, seekable: false, recorded: true },
  failed: { live: false, ended: true, seekable: false, recorded: true },
};

const run =
  (trait: keyof RunTraits) =>
  (status: RunStatus | null): boolean =>
    status !== null && RUN[status][trait];

export const isLiveStatus = run("live");
export const isEndedStatus = run("ended");
export const isSeekableStatus = run("seekable");
export const isRecordedStatus = run("recorded");

interface ExperimentTraits {
  /** The job holds the settings it started with: they cannot change under it. */
  readonly inFlight: boolean;
  /** Cancel can still stop it (summarizing is past the point of stopping). */
  readonly cancellable: boolean;
  /** It finished one way or another: completed, cancelled or failed. */
  readonly ended: boolean;
}

const EXPERIMENT: { readonly [S in ExperimentStatus]: ExperimentTraits } = {
  idle: { inFlight: false, cancellable: false, ended: false },
  starting: { inFlight: true, cancellable: true, ended: false },
  running: { inFlight: true, cancellable: true, ended: false },
  summarizing: { inFlight: true, cancellable: false, ended: false },
  completed: { inFlight: false, cancellable: false, ended: true },
  cancelled: { inFlight: false, cancellable: false, ended: true },
  failed: { inFlight: false, cancellable: false, ended: true },
};

/** An experiment that is starting, running or summarizing: it has started and counts replications. */
export type ExperimentInFlight = Extract<
  ExperimentProgress,
  { readonly status: "starting" | "running" | "summarizing" }
>;

export const experimentInFlight = (p: ExperimentProgress): p is ExperimentInFlight =>
  EXPERIMENT[p.status].inFlight;
export const experimentCancellable = (p: { readonly status: ExperimentStatus }): boolean =>
  EXPERIMENT[p.status].cancellable;
export const experimentEnded = (p: { readonly status: ExperimentStatus }): boolean =>
  EXPERIMENT[p.status].ended;
