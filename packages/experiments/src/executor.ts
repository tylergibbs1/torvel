import type { ReplicationRecord, ScenarioRef } from "@torvel/contracts";
import { type EngineModel, runReplication } from "@torvel/engine";
import { readMetric } from "./metrics.ts";
import type { ArmSource, TrackedMetric } from "./plan.ts";

/** One replication of one arm. `model` is an immutable compiled snapshot. */
export interface ReplicationTask {
  /** The arm this replication belongs to. Executors cache `model` by identity, never by arm. */
  readonly arm: ScenarioRef;
  readonly model: EngineModel;
  /** What `model` was compiled from; only executors on other machines read it. */
  readonly source: ArmSource;
  readonly replication: number;
  readonly seed: number;
  readonly horizon: number;
  readonly warmup: number;
  readonly metrics: readonly TrackedMetric[];
  /** Record mean WIP in this many buckets of the window, or null for none. */
  readonly wipBuckets: number | null;
}

/**
 * Runs replications. `run` never rejects: model failures, crashes and
 * cancellation all come back as a record. Once `signal` aborts, `run` must
 * settle promptly with status `cancelled`.
 */
export interface ReplicationExecutor {
  /** How many `run` calls may be in flight at once. */
  readonly concurrency: number;
  run(task: ReplicationTask, signal: AbortSignal): Promise<ReplicationRecord>;
  close(): Promise<void>;
}

/** Events between cancellation checks inside a replication. */
const CANCEL_CHECK_EVERY = 1_000;

/** A task as this process runs it: the compiled model, without its source. */
export type LocalTask = Omit<ReplicationTask, "source">;

/** Runs a task on the current thread and keeps only the tracked metric values. */
export function executeTask(task: LocalTask, isCancelled: () => boolean): ReplicationRecord {
  const { replication, seed } = task;
  try {
    const outcome = runReplication(
      task.model,
      {
        seed,
        horizon: task.horizon,
        warmup: task.warmup,
        replication,
        ...(task.wipBuckets === null ? {} : { wipBuckets: task.wipBuckets }),
      },
      { isCancelled, checkEvery: CANCEL_CHECK_EVERY },
    );
    if (outcome.status === "failed")
      return { status: "failed", replication, seed, error: outcome.error };
    if (outcome.status === "cancelled") return { status: "cancelled", replication, seed };
    const values: Record<string, number | null> = {};
    for (const m of task.metrics) values[m.key] = readMetric(outcome.result, m.ref);
    return {
      status: "completed",
      replication,
      seed,
      eventCount: outcome.result.eventCount,
      values,
      ...(outcome.result.wipSeries === undefined ? {} : { wip: outcome.result.wipSeries.means }),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { status: "failed", replication, seed, error: { code: "internal", message } };
  }
}

/** Default pool size: one core left for the caller, at most 8 workers. */
export function defaultConcurrency(): number {
  const cores = globalThis.navigator?.hardwareConcurrency ?? 1;
  return Math.max(1, Math.min(cores - 1, 8));
}

/**
 * Runs replications one at a time on the calling thread, yielding to the
 * event loop before each so cancellation is noticed between replications.
 * Same results as the thread executor; meant for tests and hosts without threads.
 */
export function createInProcessExecutor(): ReplicationExecutor {
  return {
    concurrency: 1,
    async run(task, signal) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (signal.aborted) {
        return { status: "cancelled", replication: task.replication, seed: task.seed };
      }
      return executeTask(task, () => signal.aborted);
    },
    async close() {},
  };
}
