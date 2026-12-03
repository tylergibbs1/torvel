import {
  type ExperimentDefinition,
  type ReplicationResult,
  type RunStatus,
  type ScenarioRef,
  UnbuiltError,
} from "@unbuilt/contracts";
import { createSimulation, runReplication } from "@unbuilt/engine";
import { startExperiment } from "@unbuilt/experiments";
import type { RunPlan } from "@unbuilt/model";
import { newExperimentId, newRunId } from "@unbuilt/persistence";
import type { Job } from "./jobs.ts";
import { summarizeRun } from "./results.ts";
import type { Session } from "./session.ts";

const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Runs a plan's replications in the background, one per event-loop turn so
 * progress events flow and cancellation is noticed between (and, through the
 * engine's control, within) replications. Stores the run when done.
 */
export function startBatchJob(session: Session, plan: RunPlan, scenario: ScenarioRef): Job {
  const { seeds, horizon, warmup } = plan.settings;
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
      session.jobs.update(job, { progress: { completed: replication + 1, total: seeds.length } });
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
    session.jobs.update(job, { status, runIds, error });
  })();
  return job;
}

/** An interactive replication advanced by simulation.step / simulation.advance. */
export function startPlaybackJob(
  session: Session,
  plan: RunPlan,
  scenario: ScenarioRef,
  seed: number,
): Job {
  const { horizon, warmup } = plan.settings;
  const simulation = createSimulation(plan.engineModel, { seed, horizon, warmup });
  return session.jobs.create("playback", [scenario], horizon, session.revision, simulation);
}

/** Starts an experiment on the session's executor. Fails fast when it cannot be planned. */
export function startExperimentJob(session: Session, definition: ExperimentDefinition): Job {
  const project = session.requireDoc().files.project;
  const revision = session.revision;
  let job: Job | null = null;
  const started = startExperiment({
    project,
    definition,
    executor: session.executor,
    onEvent: (e) => {
      if (job && e.type === "replication") {
        session.jobs.update(job, { progress: { completed: e.done, total: e.total } });
      }
    },
  });
  if (!started.ok) {
    throw new UnbuiltError(
      "validation_failed",
      `The experiment cannot run: ${started.issues[0]?.message ?? "invalid"}`,
      started.issues,
    );
  }
  const scenarios = [definition.baseline, ...definition.candidates.map((c) => c.id)];
  const created = session.jobs.create(
    "experiment",
    scenarios,
    Math.max(1, started.job.total),
    revision,
  );
  const experimentId = newExperimentId();
  created.experimentId = experimentId;
  job = created;
  created.abort.signal.addEventListener("abort", () => started.job.cancel());
  session.jobs.update(created, { status: "running" });
  created.done = started.job.result.then(
    async (result) => {
      created.experiment = result;
      await session.addExperiment({ experimentId, result, revision });
      session.jobs.update(created, {
        status: result.status === "cancelled" ? "cancelled" : "completed",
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
