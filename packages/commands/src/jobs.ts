import {
  Duration,
  ErrorInfo,
  type ExperimentResult,
  PositiveDuration,
  ScenarioRef,
  Seed,
  type SimSnapshot,
  TorvelError,
} from "@torvel/contracts";
import type { ExperimentId } from "@torvel/persistence";
import { z } from "zod";
import { Alert, ExpectationReport } from "./checks.ts";
import type { Playback } from "./playback.ts";

export const JobKind = z.enum(["simulation", "playback", "experiment"]);
export type JobKind = z.infer<typeof JobKind>;

export const JobState = z.enum(["queued", "running", "completed", "cancelled", "failed"]);
export type JobState = z.infer<typeof JobState>;

export const ArmProgress = z
  .object({
    arm: ScenarioRef,
    completed: z.number().int().nonnegative(),
    total: z.number().int().positive(),
  })
  .strict();
export type ArmProgress = z.infer<typeof ArmProgress>;

export const JobStatus = z
  .object({
    jobId: z.string(),
    kind: JobKind,
    status: JobState,
    scenarios: z.array(ScenarioRef),
    /**
     * `completed` counts only replications that produced results (a cancelled or failed
     * replication never counts), so a cancelled job says how much evidence it holds.
     * `arms` breaks an experiment's count down per arm; empty for other kinds.
     */
    progress: z
      .object({
        completed: z.number().int().nonnegative(),
        total: z.number().int().positive(),
        arms: z.array(ArmProgress),
      })
      .strict(),
    runIds: z.array(z.string()),
    error: ErrorInfo.nullable(),
    /** Playback clock in ms; null for batch jobs. */
    timeMs: z.number().int().nonnegative().nullable(),
    /** The job's `expect` checks once it finished; null when none were given or it did not complete. */
    expectation: ExpectationReport.nullable(),
    /** Set when a finished job missed an expectation (the results are kept). */
    alert: Alert,
    /**
     * An experiment's own facts, from the moment it starts, so a client that did not start it
     * (the app, for an agent's experiment) can follow it; null for other kinds.
     */
    experiment: z
      .object({
        /** Where the result is stored (`results.get`). */
        experimentId: z.string(),
        /** Replications run at once. */
        workers: z.number().int().positive(),
        /** What it runs with, so a client that did not start it can say so. */
        settings: z
          .object({
            replications: z.number().int().positive(),
            horizon: PositiveDuration,
            warmup: Duration,
            /** One per replication, the same for every arm. */
            seeds: z.array(Seed),
          })
          .strict(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type JobStatus = z.infer<typeof JobStatus>;

export interface Job {
  status: JobStatus;
  /** Model revision the job was started on. */
  readonly revision: number;
  readonly abort: AbortController;
  /** Interactive playback (kind "playback" only). */
  readonly playback: Playback | null;
  /** Settles when the job reaches a terminal state. */
  done: Promise<void>;
  /** Experiment result, once finished (kind "experiment" only). */
  experiment: ExperimentResult | null;
  /** Id the experiment result is stored under (kind "experiment" only). */
  experimentId: ExperimentId | null;
}

const TERMINAL: ReadonlySet<JobState> = new Set(["completed", "cancelled", "failed"]);
export const isTerminal = (s: JobState) => TERMINAL.has(s);

/** Tracks running and finished jobs; keeps the most recent `limit` finished ones. */
export class JobTable {
  private readonly jobs = new Map<string, Job>();
  private next = 0;
  private readonly onChange: (job: JobStatus, finished: boolean) => void;
  private readonly limit: number;

  constructor(onChange: (job: JobStatus, finished: boolean) => void, limit = 100) {
    this.onChange = onChange;
    this.limit = limit;
  }

  create(
    kind: JobKind,
    scenarios: readonly ScenarioRef[],
    total: number,
    revision: number,
    playback: Playback | null = null,
    experiment:
      | (NonNullable<JobStatus["experiment"]> & { readonly experimentId: ExperimentId })
      | null = null,
  ): Job {
    const jobId = `job_${++this.next}`;
    const job: Job = {
      status: {
        jobId,
        kind,
        status: kind === "playback" ? "running" : "queued",
        scenarios: [...scenarios],
        progress: { completed: 0, total, arms: [] },
        runIds: [],
        error: null,
        timeMs: playback ? playback.now : null,
        expectation: null,
        alert: null,
        experiment: experiment === null ? null : { ...experiment },
      },
      revision,
      abort: new AbortController(),
      playback,
      done: Promise.resolve(),
      experiment: null,
      experimentId: experiment?.experimentId ?? null,
    };
    this.jobs.set(jobId, job);
    this.prune();
    return job;
  }

  find(jobId: string): Job | undefined {
    return this.jobs.get(jobId);
  }

  get(jobId: string): Job {
    const job = this.jobs.get(jobId);
    if (!job) throw new TorvelError("not_found", `No job ${jobId}`);
    return job;
  }

  update(job: Job, patch: Partial<JobStatus>): void {
    if (isTerminal(job.status.status)) return;
    job.status = { ...job.status, ...patch };
    this.onChange(job.status, isTerminal(job.status.status));
  }

  cancel(jobId: string): JobStatus {
    const job = this.get(jobId);
    if (!isTerminal(job.status.status)) {
      job.abort.abort();
      if (job.status.kind === "playback") this.update(job, { status: "cancelled" });
    }
    return job.status;
  }

  /** Model time of the newest playback still open, or null when none is. */
  playbackTime(): number | null {
    let time: number | null = null;
    for (const job of this.jobs.values()) {
      if (job.playback !== null && !isTerminal(job.status.status)) time = job.playback.now;
    }
    return time;
  }

  cancelAll(): void {
    for (const job of this.jobs.values())
      if (!isTerminal(job.status.status)) this.cancel(job.status.jobId);
  }

  private prune(): void {
    const finished = [...this.jobs.values()].filter((j) => isTerminal(j.status.status));
    for (const j of finished.slice(0, Math.max(0, this.jobs.size - this.limit))) {
      this.jobs.delete(j.status.jobId);
    }
  }
}

export function playbackStatus(snapshot: SimSnapshot): Partial<JobStatus> {
  return {
    timeMs: snapshot.timeMs,
    progress: { completed: snapshot.timeMs, total: snapshot.horizonMs, arms: [] },
    ...(snapshot.finished ? { status: "completed" as const } : {}),
  };
}
