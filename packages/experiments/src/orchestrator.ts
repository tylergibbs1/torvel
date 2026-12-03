import type {
  ExperimentDefinition,
  ExperimentResult,
  ExperimentStatus,
  Project,
  ReplicationRecord,
  ScenarioRef,
  ValidationIssue,
} from "@unbuilt/contracts";
import { buildResult } from "./analyze.ts";
import type { ReplicationExecutor, ReplicationTask } from "./executor.ts";
import { type ExperimentPlan, planExperiment } from "./plan.ts";

export type ExperimentEvent =
  | {
      readonly type: "replication";
      readonly jobId: string;
      readonly arm: ScenarioRef;
      readonly record: ReplicationRecord;
      /** Replications finished so far (any status) and in total. */
      readonly done: number;
      readonly total: number;
    }
  | { readonly type: "finished"; readonly jobId: string; readonly status: ExperimentStatus };

export interface ExperimentJob {
  readonly id: string;
  /** Replications to run: arms that planned successfully x replications. */
  readonly total: number;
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
  readonly definition: ExperimentDefinition;
  readonly executor: ReplicationExecutor;
  readonly onEvent?: (event: ExperimentEvent) => void;
  /** Defaults to a random UUID. */
  readonly jobId?: string;
}

/**
 * Plans the experiment and starts it in the background, returning the job at
 * once. At most `executor.concurrency` replications run at a time, dispatched
 * arm by arm; results are stored by (arm, replication), so completion order
 * never affects the result.
 */
export function startExperiment(options: StartOptions): StartResult {
  const planned = planExperiment(options.project, options.definition);
  if (!planned.ok) return planned;
  const plan = planned.plan;
  const id = options.jobId ?? crypto.randomUUID();
  const controller = new AbortController();
  const runnable = plan.arms.filter((a) => a.plan.ok).length;
  const total = runnable * plan.seeds.length;
  const result = drive(plan, options.executor, controller.signal, (arm, record, done) =>
    options.onEvent?.({ type: "replication", jobId: id, arm, record, done, total }),
  ).then((records) => {
    const res = buildResult(plan, records);
    options.onEvent?.({ type: "finished", jobId: id, status: res.status });
    return res;
  });
  return { ok: true, job: { id, total, result, cancel: () => controller.abort() } };
}

async function drive(
  plan: ExperimentPlan,
  executor: ReplicationExecutor,
  signal: AbortSignal,
  report: (arm: ScenarioRef, record: ReplicationRecord, done: number) => void,
): Promise<ReplicationRecord[][]> {
  const records: ReplicationRecord[][] = plan.arms.map(() => []);
  function* tasks(): Generator<{ arm: number; task: ReplicationTask }> {
    for (const [arm, a] of plan.arms.entries()) {
      if (!a.plan.ok) continue;
      for (const [replication, seed] of plan.seeds.entries()) {
        yield {
          arm,
          task: {
            arm: a.id,
            model: a.plan.engineModel,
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
  let done = 0;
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
      done++;
      report(task.arm, record, done);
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
