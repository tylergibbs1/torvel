import {
  type ExperimentDefinition,
  type ReplicationResult,
  type RunStatus,
  type ScenarioRef,
  TorvelError,
} from "@torvel/contracts";
import { createSimulation, DEFAULT_HISTORY, DEFAULT_MOTION, runReplication } from "@torvel/engine";
import { type ReplicationTally, startExperiment } from "@torvel/experiments";
import { baseModelHash, type RunPlan } from "@torvel/model";
import { newExperimentId, newRunId } from "@torvel/persistence";
import type { ArmExpectation, RunExpectation } from "./checks.ts";
import { checkExperiment, checkRun, expectationAlert } from "./expect.ts";
import type { Job, JobStatus } from "./jobs.ts";
import { Playback } from "./playback.ts";
import { summarizeRun } from "./results.ts";
import type { Session } from "./session.ts";

const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Runs a plan's replications in the background, one per event-loop turn so
 * progress events flow and cancellation is noticed between (and, through the
 * engine's control, within) replications. Stores the run when done.
 */
export function startBatchJob(
  session: Session,
  plan: RunPlan,
  scenario: ScenarioRef,
  expect: readonly RunExpectation[] = [],
): Job {
  const { seeds, horizon, warmup } = plan.settings;
  const project = session.requireDoc().files.project;
  const job = session.jobs.create("simulation", [scenario], seeds.length, session.revision);
  const signal = job.abort.signal;
  job.done = (async () => {
    session.jobs.update(job, { status: "running" });
    const results: ReplicationResult[] = [];
    let status: RunStatus = "completed";
    let error = null;
    for (const [replication, seed] of seeds.entries()) {
      await yieldToEventLoop();
      if (signal.aborted) {
        status = "cancelled";
        break;
      }
      const outcome = runReplication(
        plan.engineModel,
        { seed, horizon, warmup, replication },
        { isCancelled: () => signal.aborted },
      );
      if (outcome.status === "failed") {
        status = "failed";
        error = outcome.error;
        break;
      }
      results.push(outcome.result);
      if (outcome.status === "cancelled") {
        status = "cancelled";
        break;
      }
      session.jobs.update(job, {
        progress: { completed: replication + 1, total: seeds.length, arms: [] },
      });
    }
    const runIds: string[] = [];
    if (results.length > 0) {
      const manifest = { ...plan.manifest, status };
      const runId = newRunId();
      await session.addRun({
        runId,
        manifest,
        summary: summarizeRun(manifest, results, plan.warnings),
        replications: results,
      });
      runIds.push(runId);
    }
    const checked =
      status === "completed" && expect.length > 0 ? checkRun(expect, results, project) : null;
    session.jobs.update(job, {
      status,
      runIds,
      error,
      expectation: checked,
      alert:
        checked === null
          ? null
          : expectationAlert(checked, `The run is kept as ${runIds[0]} (results.get).`),
    });
  })();
  return job;
}

/**
 * An interactive replication advanced by simulation.step / simulation.advance,
 * recording its history (simulation.history) and entity motion (simulation.motion). Recording costs time per event,
 * so batch runs and experiments never record.
 */
export function startPlaybackJob(
  session: Session,
  plan: RunPlan,
  scenario: ScenarioRef,
  seed: number,
): Job {
  const { horizon, warmup } = plan.settings;
  const playback = new Playback(() =>
    createSimulation(plan.engineModel, {
      seed,
      horizon,
      warmup,
      history: DEFAULT_HISTORY,
      motion: DEFAULT_MOTION,
    }),
  );
  return session.jobs.create("playback", [scenario], horizon, session.revision, playback);
}

/** Starts an experiment on the session's executor. Fails fast when it cannot be planned. */
export function startExperimentJob(
  session: Session,
  definition: ExperimentDefinition,
  expect: readonly ArmExpectation[] = [],
): Job {
  const { project, layout } = session.requireDoc().files;
  const revision = session.revision;
  const base = baseModelHash(project);
  let job: Job | null = null;
  const started = startExperiment({
    project,
    layout,
    definition,
    executor: session.executor,
    onEvent: (e) => {
      if (job && e.type === "replication")
        session.jobs.update(job, { progress: progressOf(e.tally) });
    },
  });
  if (!started.ok) {
    throw new TorvelError(
      "validation_failed",
      `The experiment cannot run: ${started.issues[0]?.message ?? "invalid"}`,
      started.issues,
    );
  }
  const scenarios = [definition.baseline, ...definition.candidates.map((c) => c.id)];
  const experimentId = newExperimentId();
  const created = session.jobs.create(
    "experiment",
    scenarios,
    Math.max(1, started.job.total),
    revision,
    null,
    {
      experimentId,
      workers: session.executor.concurrency,
      settings: {
        replications: definition.replications,
        horizon: definition.horizon,
        warmup: definition.warmup,
        seeds: [...started.job.seeds],
      },
    },
  );
  job = created;
  created.abort.signal.addEventListener("abort", () => started.job.cancel());
  session.jobs.update(created, { status: "running" });
  created.done = started.job.result.then(
    async (result) => {
      created.experiment = result;
      await session.addExperiment({ experimentId, result, revision, baseModelHash: base });
      const completed = result.status !== "cancelled";
      const checked =
        completed && expect.length > 0
          ? checkExperiment(expect, result, definition.baseline, project)
          : null;
      session.jobs.update(created, {
        status: completed ? "completed" : "cancelled",
        expectation: checked,
        alert:
          checked === null
            ? null
            : expectationAlert(checked, `The experiment is kept as ${experimentId} (results.get).`),
      });
    },
    (err: unknown) => {
      session.jobs.update(created, {
        status: "failed",
        error: { code: "internal", message: err instanceof Error ? err.message : String(err) },
      });
    },
  );
  return created;
}

/** Job progress from the orchestrator's tally: only completed replications count as done. */
function progressOf(tally: ReplicationTally): JobStatus["progress"] {
  return {
    completed: tally.completed,
    total: Math.max(1, tally.total),
    arms: tally.arms.map((a) => ({ arm: a.arm, completed: a.completed, total: a.total })),
  };
}
