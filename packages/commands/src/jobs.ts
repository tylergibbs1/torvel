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

/**
 * `ended` is a playback at its horizon: still open, so a seek back runs it again and cancel
 * closes it. The three after it are final.
 */
export const JobState = z.enum(["queued", "running", "ended", "completed", "cancelled", "failed"]);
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
  /** Changed only by JobTable, through `jobTransition`. */
  readonly status: JobStatus;
  /** Model revision the job was started on. */
  readonly revision: number;
  readonly abort: AbortController;
  /** Interactive playback (kind "playback" only). */
  readonly playback: Playback | null;
  /** Settles (never rejects) when the job reaches a terminal state. Set by `JobTable.run`. */
  readonly done: Promise<void>;
  /** Experiment result, once finished (kind "experiment" only). */
  experiment: ExperimentResult | null;
  /** Id the experiment result is stored under (kind "experiment" only). */
  experimentId: ExperimentId | null;
}

/**
 * Every move a job's status may make. A batch run or experiment goes queued → running → one end,
 * and a queued one may also be cancelled or fail before it starts. An interactive playback moves
 * between running and ended (at the horizon; a seek back runs it again) until it is closed or
 * fails. An end is final: a late report after a cancel changes nothing.
 */
const BATCH: { readonly [S in JobState]: readonly JobState[] } = {
  queued: ["running", "cancelled", "failed"],
  running: ["completed", "cancelled", "failed"],
  ended: [],
  completed: [],
  cancelled: [],
  failed: [],
};
const NEXT: { readonly [K in JobKind]: { readonly [S in JobState]: readonly JobState[] } } = {
  simulation: BATCH,
  experiment: BATCH,
  playback: {
    ...BATCH,
    queued: [],
    running: ["ended", "cancelled", "failed"],
    ended: ["running", "cancelled", "failed"],
  },
};

/** The status after asking a `kind` job to move `from` to `to`, or null when that is not allowed. */
export function jobTransition(kind: JobKind, from: JobState, to: JobState): JobState | null {
  return NEXT[kind][from].includes(to) ? to : null;
}

const TERMINAL: { readonly [S in JobState]: boolean } = {
  queued: false,
  running: false,
  ended: false,
  completed: true,
  cancelled: true,
  failed: true,
};

/** True once a job is over for good: completed, cancelled or failed. */
export const isTerminal = (s: JobState) => TERMINAL[s];

/** What a job reports while it runs; its status moves only through `JobTable.transition`. */
export type JobPatch = Partial<Omit<JobStatus, "jobId" | "kind" | "status">>;

/** How a job's work ended, with what it leaves on its status. */
export type JobEnd = { readonly status: "completed" | "cancelled" | "failed" } & JobPatch;

/** A job as JobTable changes it; everyone else sees `Job`'s readonly fields. */
type MutableJob = { -readonly [K in keyof Job]: Job[K] };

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
    const job: MutableJob = {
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

  /** Reports progress on a job that has not ended; ignored once it has. */
  update(job: Job, patch: JobPatch): void {
    if (isTerminal(job.status.status)) return;
    this.write(job, { ...job.status, ...patch });
  }

  /** Moves a job's status; a move the lifecycle does not allow changes nothing. */
  transition(job: Job, to: JobState, patch: JobPatch = {}): boolean {
    const next = jobTransition(job.status.kind, job.status.status, to);
    if (next === null) return false;
    this.write(job, { ...job.status, ...patch, status: next });
    return true;
  }

  /**
   * Runs a job's work and always ends the job: with the state the work returns, or `failed`
   * when it throws. `done` settles once the job has ended and never rejects.
   */
  run(job: Job, work: () => Promise<JobEnd>): void {
    this.transition(job, "running");
    (job as MutableJob).done = work().then(
      ({ status, ...patch }) => {
        this.transition(job, status, patch);
      },
      (err: unknown) => {
        this.transition(job, "failed", {
          error: { code: "internal", message: err instanceof Error ? err.message : String(err) },
        });
      },
    );
  }

  cancel(jobId: string): JobStatus {
    const job = this.get(jobId);
    if (!isTerminal(job.status.status)) {
      job.abort.abort();
      if (job.status.kind === "playback") this.transition(job, "cancelled");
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

  private write(job: Job, status: JobStatus): void {
    (job as MutableJob).status = status;
    this.onChange(status, isTerminal(status.status));
  }

  private prune(): void {
    const finished = [...this.jobs.values()].filter((j) => isTerminal(j.status.status));
    for (const j of finished.slice(0, Math.max(0, this.jobs.size - this.limit))) {
      this.jobs.delete(j.status.jobId);
    }
  }
}

export function playbackStatus(snapshot: SimSnapshot): JobPatch {
  return {
    timeMs: snapshot.timeMs,
    progress: { completed: snapshot.timeMs, total: snapshot.horizonMs, arms: [] },
  };
}
