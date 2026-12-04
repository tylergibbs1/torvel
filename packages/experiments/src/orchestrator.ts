import type {
  ExperimentDefinition,
  ExperimentResult,
  ExperimentStatus,
  Layout,
  Project,
  ReplicationRecord,
  ScenarioRef,
  ValidationIssue,
} from "@torvel/contracts";
import { buildResult } from "./analyze.ts";
import type { ReplicationExecutor, ReplicationTask } from "./executor.ts";
import { type ExperimentPlan, type PlannedArm, planExperiment } from "./plan.ts";

export type ExperimentEvent =
  | {
      readonly type: "replication";
      readonly jobId: string;
      readonly arm: ScenarioRef;
      readonly record: ReplicationRecord;
      /** Where every replication stands after this one settled. */
      readonly tally: ReplicationTally;
    }
  | { readonly type: "finished"; readonly jobId: string; readonly status: ExperimentStatus };

/** Replications of one arm that completed, out of the arm's planned total. */
export interface ArmTally {
  readonly arm: ScenarioRef;
  readonly completed: number;
  readonly total: number;
}

/**
 * Settled replications by outcome. `completed` counts only replications that produced values, so a
 * cancelled run reports how much evidence it really holds; `settled` counts every outcome.
 */
export interface ReplicationTally {
  readonly completed: number;
  readonly cancelled: number;
  readonly failed: number;
  readonly settled: number;
  readonly total: number;
  readonly arms: readonly ArmTally[];
}

export interface ExperimentJob {
  readonly id: string;
  /** Replications to run: arms that planned successfully x replications. */
  readonly total: number;
  /** The seed each replication runs with, the same list for every arm. */
  readonly seeds: readonly number[];
  /** Settles once every replication finished or was cancelled. Never rejects for run failures. */
  readonly result: Promise<ExperimentResult>;
  /** Stops dispatching and cancels in-flight replications; `result` then has status `cancelled`. */
  cancel(): void;
}

export type StartResult =
  | { readonly ok: true; readonly job: ExperimentJob }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

export interface StartOptions {
  readonly project: Project;
  /** Paths that the project's Move To objects follow. */
  readonly layout?: Layout;
  readonly definition: ExperimentDefinition;
  readonly executor: ReplicationExecutor;
  readonly onEvent?: (event: ExperimentEvent) => void;
  /** Defaults to a random UUID. */
  readonly jobId?: string;
}

/**
 * Plans the experiment and starts it in the background, returning the job at
 * once. At most `executor.concurrency` replications run at a time, dispatched
 * replication by replication across the arms; results are stored by (arm,
 * replication), so completion order never affects the result.
 */
export function startExperiment(options: StartOptions): StartResult {
  const planned = planExperiment(options.project, options.definition, options.layout);
  if (!planned.ok) return planned;
  const plan = planned.plan;
  const id = options.jobId ?? crypto.randomUUID();
  const controller = new AbortController();
  const runnable = plan.arms.filter((a) => a.plan.ok).length;
  const total = runnable * plan.seeds.length;
  const result = drive(plan, options.executor, controller.signal, (arm, record, tally) =>
    options.onEvent?.({ type: "replication", jobId: id, arm, record, tally }),
  ).then((records) => {
    const res = buildResult(plan, records);
    options.onEvent?.({ type: "finished", jobId: id, status: res.status });
    return res;
  });
  return {
    ok: true,
    job: { id, total, seeds: plan.seeds, result, cancel: () => controller.abort() },
  };
}

async function drive(
  plan: ExperimentPlan,
  executor: ReplicationExecutor,
  signal: AbortSignal,
  report: (arm: ScenarioRef, record: ReplicationRecord, tally: ReplicationTally) => void,
): Promise<ReplicationRecord[][]> {
  const records: ReplicationRecord[][] = plan.arms.map(() => []);
  const runnable = plan.arms.flatMap((a, i) => (a.plan.ok ? [i] : []));
  const perArm = plan.arms.map(() => 0);
  const outcomes = { completed: 0, cancelled: 0, failed: 0 };
  const tally = (): ReplicationTally => {
    const settled = outcomes.completed + outcomes.cancelled + outcomes.failed;
    return {
      ...outcomes,
      settled,
      total: runnable.length * plan.seeds.length,
      arms: runnable.map((i) => ({
        arm: (plan.arms[i] as PlannedArm).id,
        completed: perArm[i] as number,
        total: plan.seeds.length,
      })),
    };
  };
  // Replication-major: seed i runs in every arm before seed i + 1 in any, so whenever the
  // experiment stops, the finished replications pair across arms (common random numbers).
  function* tasks(): Generator<{ arm: number; task: ReplicationTask }> {
    for (const [replication, seed] of plan.seeds.entries()) {
      for (const [arm, a] of plan.arms.entries()) {
        if (!a.plan.ok) continue;
        yield {
          arm,
          task: {
            arm: a.id,
            model: a.plan.engineModel,
            source: a.plan.source,
            replication,
            seed,
            horizon: plan.horizon,
            warmup: plan.warmup,
            metrics: plan.metrics,
            wipBuckets: plan.wipBuckets,
          },
        };
      }
    }
  }
  const queue = tasks();
  const lane = async () => {
    for (let next = queue.next(); !next.done; next = queue.next()) {
      const { arm, task } = next.value;
      const record = signal.aborted
        ? cancelled(task)
        : await executor.run(task, signal).catch(
            (err: unknown): ReplicationRecord => ({
              status: "failed",
              replication: task.replication,
              seed: task.seed,
              error: {
                code: "internal",
                message: err instanceof Error ? err.message : String(err),
              },
            }),
          );
      (records[arm] as ReplicationRecord[])[task.replication] = record;
      outcomes[record.status]++;
      if (record.status === "completed") perArm[arm] = (perArm[arm] as number) + 1;
      report(task.arm, record, tally());
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, executor.concurrency) }, lane));
  return records;
}

const cancelled = (task: ReplicationTask): ReplicationRecord => ({
  status: "cancelled",
  replication: task.replication,
  seed: task.seed,
});
