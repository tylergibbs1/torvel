import {
  Duration,
  HistoryWindowShape,
  MAX_SERIES_BUCKETS,
  MotionLog,
  MotionWindowShape,
  PositiveDuration,
  RunHistory,
  type RunSettings,
  ScenarioRef,
  Seed,
  SimSnapshot,
  TorvelError,
} from "@torvel/contracts";
import { planRun } from "@torvel/model";
import { z } from "zod";
import { Alert, ExpectationReport, RunExpectation } from "../checks.ts";
import { defineCommand, needsProject } from "../command.ts";
import { checkExpectationRefs } from "../expect.ts";
import { isTerminal, type Job, type JobState, JobStatus, playbackStatus } from "../jobs.ts";
import type { Playback as PlaybackRun } from "../playback.ts";
import { startBatchJob, startPlaybackJob } from "../runner.ts";
import type { Session } from "../session.ts";
import { currentFiles } from "./shared.ts";

const JobId = z.string().min(1).describe("Job id returned by simulation.start.");

export const simulationStart = defineCommand({
  name: "simulation.start",
  title: "Start simulation",
  use: "Use to run one scenario: batch mode for statistics, interactive mode to step through events.",
  description:
    'Starts a run of one scenario and returns a job id at once. mode "batch" runs replications headless and stores a run (results.get with the runId from job.status); mode "interactive" creates a playback advanced with simulation.step / simulation.advance. Overrides apply to this run only. wait: true returns after a batch finishes.',
  scope: "run",
  effects: { destructive: false, idempotent: false, openWorld: false },
  ui: { label: "Run", icon: "play", toolbar: { group: "run", order: 1 }, key: "Mod+R" },
  enabled: needsProject,
  input: {
    scenario: ScenarioRef.default("baseline"),
    mode: z.enum(["batch", "interactive"]).default("batch"),
    replications: z.number().int().min(1).max(10_000).optional(),
    seed: Seed.optional().describe("Base seed; replication i uses seed + i."),
    horizon: PositiveDuration.optional(),
    warmup: Duration.optional(),
    wait: z
      .boolean()
      .default(false)
      .describe(
        "Batch only: return after the run finishes. Over MCP the call reports progress and stops the run if cancelled.",
      ),
    observe: z
      .object({
        buckets: z
          .number()
          .int()
          .min(1)
          .max(MAX_SERIES_BUCKETS)
          .optional()
          .describe(
            "Record WIP and every object's occupancy in this many equal time buckets (results.series).",
          ),
        tallies: z
          .boolean()
          .optional()
          .describe(
            "Record every cycle time, time in object and queue wait for percentiles and histograms (results.distribution).",
          ),
      })
      .strict()
      .optional()
      .describe(
        "Batch only: keep time series and per-entity distributions for analysis. Off by default; costs memory per replication.",
      ),
    expect: z
      .array(RunExpectation)
      .max(20)
      .optional()
      .describe(
        'Batch only: KPI assertions checked when the run finishes, e.g. [{metric: {scope: "system", metric: "throughputPerHour"}, min: 40}]. A miss is reported as an error that keeps the run.',
      ),
  },
  job: { cancel: "job.cancel" },
  output: z
    .object({
      jobId: z.string(),
      status: JobStatus.shape.status,
      runId: z.string().nullable(),
      /** Present when the call passed `expect` and waited for the run. */
      expectation: ExpectationReport.nullable().optional(),
      alert: Alert.optional(),
    })
    .strict(),
  examples: [
    { title: "Baseline with project settings", input: {} },
    {
      title: "10 replications of a scenario, wait for the result",
      input: { scenario: "two_assemblers", replications: 10, seed: 42, wait: true },
    },
    { title: "Interactive playback", input: { mode: "interactive", seed: 7 } },
    {
      title: "Keep series and distributions for a warm-up and percentile study",
      input: {
        replications: 5,
        horizon: { value: 48, unit: "h" },
        observe: { buckets: 96, tallies: true },
        wait: true,
      },
    },
    {
      title: "Check that throughput reaches 40 per hour",
      input: {
        wait: true,
        expect: [{ metric: { scope: "system", metric: "throughputPerHour" }, min: 40 }],
      },
    },
  ],
  handler: async (input, { session }) => {
    const { project, layout } = currentFiles(session);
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
    const planned = planRun(project, { scenario: input.scenario, settings, layout });
    if (!planned.ok) {
      throw new TorvelError(
        "validation_failed",
        `Cannot run "${input.scenario}": ${planned.issues.length} validation error(s). First: ${planned.issues[0]?.message}`,
        planned.issues,
      );
    }
    const expect = input.expect ?? [];
    if (expect.length > 0 && input.mode === "interactive") {
      throw new TorvelError(
        "invalid_input",
        "expect applies to batch runs; drop it or use mode batch.",
      );
    }
    checkExpectationRefs(expect, project);
    if (input.observe !== undefined && input.mode === "interactive") {
      throw new TorvelError(
        "invalid_input",
        "observe applies to batch runs; interactive runs record history (simulation.history) instead.",
      );
    }
    if (input.mode === "interactive") {
      const seed = planned.plan.settings.seeds[0] ?? 1;
      const job = startPlaybackJob(session, planned.plan, input.scenario, seed);
      return { jobId: job.status.jobId, status: job.status.status, runId: null };
    }
    const job = startBatchJob(session, planned.plan, input.scenario, expect, input.observe);
    if (input.wait) await job.done;
    return {
      jobId: job.status.jobId,
      status: job.status.status,
      runId: job.status.runIds[0] ?? null,
      ...(expect.length > 0 && input.wait
        ? { expectation: job.status.expectation, alert: job.status.alert }
        : {}),
    };
  },
});

export const simulationStatus = defineCommand({
  name: "simulation.status",
  title: "Job status",
  use: "Use after simulation.start without wait to poll progress and get the runId when done.",
  description:
    "Status, progress and run ids of a simulation, playback or experiment job. Poll a batch run until status is completed, cancelled or failed; a playback is running, or ended at its horizon (a seek back runs it again; still open until cancelled).",
  scope: "read",
  // Agents use job.status / job.cancel, which cover every kind of job.
  actors: ["gui", "cli"],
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
  effects: { destructive: true, idempotent: true, openWorld: false },
  // Agents use job.status / job.cancel, which cover every kind of job.
  actors: ["gui", "cli"],
  ui: { label: "Stop", icon: "stop", toolbar: { group: "run", order: 4 }, key: "Mod+." },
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

const Playback = z
  .object({
    job: JobStatus,
    snapshot: SimSnapshot,
    epoch: z
      .number()
      .int()
      .nonnegative()
      .describe("Backward seeks so far: a snapshot of a higher epoch may be earlier in time."),
  })
  .strict();

type PlaybackJob = Job & { readonly playback: PlaybackRun };

function playbackJob(session: Session, jobId: string): PlaybackJob {
  const job = session.jobs.get(jobId);
  if (job.playback === null) {
    throw new TorvelError("invalid_input", `${jobId} is not an interactive playback job`);
  }
  return job as PlaybackJob;
}

function playback(session: Session, jobId: string): PlaybackJob {
  const job = playbackJob(session, jobId);
  if (job.status.status === "cancelled")
    throw new TorvelError("cancelled", `${jobId} was cancelled`);
  return job;
}

function publish(session: Session, job: PlaybackJob) {
  const snapshot = job.playback.snapshot();
  const epoch = job.playback.epoch;
  // At the horizon the playback is ended; a seek back runs it again. Same state: just progress.
  const at: JobState = snapshot.finished ? "ended" : "running";
  if (at === job.status.status) session.jobs.update(job, playbackStatus(snapshot));
  else session.jobs.transition(job, at, playbackStatus(snapshot));
  session.emitSnapshot({ type: "run.snapshot", jobId: job.status.jobId, snapshot, epoch });
  return { job: job.status, snapshot, epoch };
}

export const simulationStep = defineCommand({
  name: "simulation.step",
  title: "Step simulation",
  use: "Use in an interactive playback to process a few events at a time and inspect the state.",
  description:
    "Processes the next `count` events of an interactive playback and returns the engine snapshot (clock, object states, entities) and the job. At the horizon there is nothing left to process and the job is ended.",
  scope: "run",
  effects: { destructive: false, idempotent: false, openWorld: false },
  ui: { label: "Step", icon: "step-forward", toolbar: { group: "run", order: 2 } },
  input: { jobId: JobId, count: z.number().int().min(1).max(1_000_000).default(1) },
  output: Playback,
  examples: [{ title: "Next event", input: { jobId: "job_1" } }],
  handler: (input, { session }) => {
    const job = playback(session, input.jobId);
    job.playback.step(input.count);
    return publish(session, job);
  },
});

export const simulationAdvance = defineCommand({
  name: "simulation.advance",
  title: "Advance simulation",
  use: "Use in an interactive playback to move the clock forward by a duration, or to any time.",
  description:
    "Moves an interactive playback to an absolute time (toMs) or forward by a duration (byMs), capped at the horizon, and returns the snapshot. At the horizon the job is ended; a toMs earlier than now runs it again. Seeking back: the run is replayed from the start with the same seed, so the state at a time is always the same, and the epoch goes up.",
  scope: "run",
  effects: { destructive: false, idempotent: false, openWorld: false },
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
    { title: "Back to 10 min", input: { jobId: "job_1", toMs: 600_000 } },
  ],
  handler: (input, { session }) => {
    if ((input.toMs === undefined) === (input.byMs === undefined)) {
      throw new TorvelError("invalid_input", "Pass exactly one of toMs or byMs");
    }
    const job = playback(session, input.jobId);
    job.playback.seek(input.toMs ?? job.playback.now + (input.byMs ?? 0));
    return publish(session, job);
  },
});

export const simulationHistory = defineCommand({
  name: "simulation.history",
  title: "Run history",
  use: "Use to see how object states, queue lengths and system KPIs evolved over model time in an interactive playback.",
  description:
    'Recorded history of an interactive playback over [fromMs, toMs): per object, columnar segments of state (index into "states") and occupancy; for the system, WIP and the arrivals, completions and summed cycle time per segment. Covers everything simulated so far, also past the playhead after a seek back. maxSegments coarsens lanes for display; merged segments carry exact per-state time and mean/max occupancy.',
  scope: "read",
  ui: { label: "Run History", icon: "timeline" },
  input: { jobId: JobId, ...HistoryWindowShape },
  output: RunHistory,
  examples: [
    { title: "Everything so far", input: { jobId: "job_1" } },
    {
      title: "First hour at chart resolution",
      input: { jobId: "job_1", fromMs: 0, toMs: 3_600_000, maxSegments: 600 },
    },
  ],
  handler: (input, { session }) => {
    const { jobId, ...window } = input;
    return playbackJob(session, jobId).playback.history(window);
  },
});

export const simulationMotion = defineCommand({
  name: "simulation.motion",
  title: "Entity motion",
  use: "Use to see where each entity was over model time in an interactive playback, for animation or to follow one part through the system.",
  description:
    "Entity stays of an interactive playback overlapping [fromMs, toMs]: for each, the entity, the object it was in, when it entered, when its timed activity there finished (-1: not yet or none) and when it left (-1: still there). Exact at event instants, so positions at any time follow deterministically. Stay ids let a reader merge windows. Covers everything simulated so far, also past the playhead after a seek back.",
  scope: "read",
  ui: { label: "Entity Motion", icon: "block-transport-link" },
  input: { jobId: JobId, ...MotionWindowShape },
  output: MotionLog,
  examples: [
    { title: "Everything so far", input: { jobId: "job_1" } },
    { title: "One minute", input: { jobId: "job_1", fromMs: 600_000, toMs: 660_000 } },
  ],
  handler: (input, { session }) => {
    const { jobId, ...window } = input;
    return playbackJob(session, jobId).playback.motion(window);
  },
});
