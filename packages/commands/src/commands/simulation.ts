import {
  Duration,
  PositiveDuration,
  type RunSettings,
  ScenarioRef,
  Seed,
  SimSnapshot,
  UnbuiltError,
} from "@unbuilt/contracts";
import { planRun } from "@unbuilt/model";
import { z } from "zod";
import { defineCommand, needsProject } from "../command.ts";
import { isTerminal, type Job, JobStatus, playbackStatus } from "../jobs.ts";
import { startBatchJob, startPlaybackJob } from "../runner.ts";
import type { Session } from "../session.ts";
import { currentFiles } from "./shared.ts";

const JobId = z.string().min(1).describe("Job id returned by simulation.start.");

export const simulationStart = defineCommand({
  name: "simulation.start",
  title: "Start simulation",
  use: "Use to run one scenario: batch mode for statistics, interactive mode to step through events.",
  description:
    'Starts a run of one scenario and returns a job id at once. mode "batch" runs replications headless and stores a run (results.get with the runId from simulation.status); mode "interactive" creates a playback advanced with simulation.step / simulation.advance. Overrides apply to this run only. wait: true returns after a batch finishes.',
  scope: "run",
  ui: { label: "Run", icon: "play", toolbar: { group: "run", order: 1 }, key: "Mod+R" },
  enabled: needsProject,
  input: {
    scenario: ScenarioRef.default("baseline"),
    mode: z.enum(["batch", "interactive"]).default("batch"),
    replications: z.number().int().min(1).max(10_000).optional(),
    seed: Seed.optional().describe("Base seed; replication i uses seed + i."),
    horizon: PositiveDuration.optional(),
    warmup: Duration.optional(),
    wait: z.boolean().default(false),
  },
  output: z
    .object({ jobId: z.string(), status: JobStatus.shape.status, runId: z.string().nullable() })
    .strict(),
  examples: [
    { title: "Baseline with project settings", input: {} },
    {
      title: "10 replications of a scenario, wait for the result",
      input: { scenario: "two_assemblers", replications: 10, seed: 42, wait: true },
    },
    { title: "Interactive playback", input: { mode: "interactive", seed: 7 } },
  ],
  handler: async (input, { session }) => {
    const project = currentFiles(session).project;
    const base = project.runSettings;
    const reseed = input.seed !== undefined || input.replications !== undefined;
    const replications = input.replications ?? base.replications;
    const settings: RunSettings = {
      ...base,
      ...(input.horizon ? { horizon: input.horizon } : {}),
      ...(input.warmup ? { warmup: input.warmup } : {}),
      replications,
      seedPolicy: reseed
        ? {
            kind: "sequential",
            baseSeed:
              input.seed ?? (base.seedPolicy.kind === "sequential" ? base.seedPolicy.baseSeed : 1),
          }
        : base.seedPolicy,
    };
    const planned = planRun(project, { scenario: input.scenario, settings });
    if (!planned.ok) {
      throw new UnbuiltError(
        "validation_failed",
        `Cannot run "${input.scenario}": ${planned.issues.length} validation error(s). First: ${planned.issues[0]?.message}`,
        planned.issues,
      );
    }
    if (input.mode === "interactive") {
      const seed = planned.plan.settings.seeds[0] ?? 1;
      const job = startPlaybackJob(session, planned.plan, input.scenario, seed);
      return { jobId: job.status.jobId, status: job.status.status, runId: null };
    }
    const job = startBatchJob(session, planned.plan, input.scenario);
    if (input.wait) await job.done;
    return {
      jobId: job.status.jobId,
      status: job.status.status,
      runId: job.status.runIds[0] ?? null,
    };
  },
});

export const simulationStatus = defineCommand({
  name: "simulation.status",
  title: "Job status",
  use: "Use after simulation.start without wait to poll progress and get the runId when done.",
  description:
    "Status, progress and run ids of a simulation, playback or experiment job. Poll until status is completed, cancelled or failed.",
  scope: "read",
  ui: { label: "Job Status", icon: "activity" },
  input: { jobId: JobId },
  output: JobStatus,
  examples: [{ title: "Check a job", input: { jobId: "job_1" } }],
  handler: (input, { session }) => session.jobs.get(input.jobId).status,
});

export const simulationCancel = defineCommand({
  name: "simulation.cancel",
  title: "Cancel job",
  use: "Use to stop a running simulation or close an interactive playback.",
  description:
    "Cancels a running job. Completed replications are kept and stored as a cancelled run.",
  scope: "run",
  ui: { label: "Stop", icon: "square", toolbar: { group: "run", order: 4 }, key: "Mod+." },
  input: { jobId: JobId },
  output: JobStatus,
  examples: [{ title: "Cancel", input: { jobId: "job_1" } }],
  handler: async (input, { session }) => {
    const status = session.jobs.cancel(input.jobId);
    if (isTerminal(status.status)) return status;
    await session.jobs.get(input.jobId).done;
    return session.jobs.get(input.jobId).status;
  },
});

const Playback = z.object({ job: JobStatus, snapshot: SimSnapshot }).strict();

function playback(
  session: Session,
  jobId: string,
): Job & { simulation: NonNullable<Job["simulation"]> } {
  const job = session.jobs.get(jobId);
  if (job.simulation === null) {
    throw new UnbuiltError("invalid_input", `${jobId} is not an interactive playback job`);
  }
  if (job.status.status === "cancelled")
    throw new UnbuiltError("cancelled", `${jobId} was cancelled`);
  return job as Job & { simulation: NonNullable<Job["simulation"]> };
}

function publish(session: Session, job: Job, snapshot: SimSnapshot) {
  session.jobs.update(job, playbackStatus(snapshot));
  session.emitSnapshot({ type: "run.snapshot", jobId: job.status.jobId, snapshot });
  return { job: job.status, snapshot };
}

export const simulationStep = defineCommand({
  name: "simulation.step",
  title: "Step simulation",
  use: "Use in an interactive playback to process a few events at a time and inspect the state.",
  description:
    "Processes the next `count` events of an interactive playback and returns the engine snapshot (clock, object states, entities).",
  scope: "run",
  ui: { label: "Step", icon: "step-forward", toolbar: { group: "run", order: 2 } },
  input: { jobId: JobId, count: z.number().int().min(1).max(1_000_000).default(1) },
  output: Playback,
  examples: [{ title: "Next event", input: { jobId: "job_1" } }],
  handler: (input, { session }) => {
    const job = playback(session, input.jobId);
    for (let i = 0; i < input.count && job.simulation.step(); i++);
    return publish(session, job, job.simulation.snapshot());
  },
});

export const simulationAdvance = defineCommand({
  name: "simulation.advance",
  title: "Advance simulation",
  use: "Use in an interactive playback to move the clock forward by a duration.",
  description:
    "Advances an interactive playback to an absolute time (toMs) or by a duration (byMs), capped at the horizon, and returns the snapshot.",
  scope: "run",
  ui: { label: "Advance", icon: "fast-forward", toolbar: { group: "run", order: 3 } },
  input: {
    jobId: JobId,
    toMs: z.number().int().nonnegative().optional(),
    byMs: z.number().int().positive().optional(),
  },
  output: Playback,
  examples: [
    { title: "Advance one minute", input: { jobId: "job_1", byMs: 60_000 } },
    { title: "Jump to 1 h", input: { jobId: "job_1", toMs: 3_600_000 } },
  ],
  handler: (input, { session }) => {
    if ((input.toMs === undefined) === (input.byMs === undefined)) {
      throw new UnbuiltError("invalid_input", "Pass exactly one of toMs or byMs");
    }
    const job = playback(session, input.jobId);
    const sim = job.simulation;
    const target = Math.min(input.toMs ?? sim.now + (input.byMs ?? 0), sim.horizon);
    if (target < sim.now)
      throw new UnbuiltError("invalid_input", "Playback cannot go back in time");
    sim.advanceTo(target);
    return publish(session, job, sim.snapshot());
  },
});
