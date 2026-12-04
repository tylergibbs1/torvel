import { type StudyDefinition, TorvelError } from "@torvel/contracts";
import { startStudy } from "@torvel/experiments";
import { baseModelHash } from "@torvel/model";
import { newExperimentId } from "@torvel/persistence";
import type { Job } from "./jobs.ts";
import type { Session } from "./session.ts";

/**
 * Starts a study on the session's executor and stores its result as an experiment (results.get
 * reads it with its `study` analysis). Fails fast when the study cannot be planned.
 */
export function startStudyJob(session: Session, definition: StudyDefinition): Job {
  const { project, layout } = session.requireDoc().files;
  const revision = session.revision;
  const base = baseModelHash(project);
  let job: Job | null = null;
  const started = startStudy({
    project,
    layout,
    definition,
    executor: session.executor,
    onProgress: (p) => {
      if (job)
        session.jobs.update(job, {
          progress: { completed: p.settled, total: Math.max(p.planned, p.settled), arms: [] },
        });
    },
  });
  if (!started.ok) {
    throw new TorvelError(
      "validation_failed",
      `The study cannot run: ${started.issues[0]?.message ?? "invalid"}`,
      started.issues,
    );
  }
  const experimentId = newExperimentId();
  const replications =
    definition.method.kind === "precision"
      ? definition.method.initialReplications
      : definition.replications;
  const created = session.jobs.create(
    "experiment",
    [definition.scenario],
    Math.max(1, started.job.planned),
    revision,
    null,
    {
      experimentId,
      workers: session.executor.concurrency,
      settings: {
        replications,
        horizon: definition.horizon,
        warmup: definition.warmup,
        seeds: Array.from({ length: replications }, (_, i) => (definition.baseSeed + i) >>> 0),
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
