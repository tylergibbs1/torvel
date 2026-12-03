import {
  ErrorInfo,
  type ExperimentResult,
  ScenarioRef,
  type SimSnapshot,
  UnbuiltError,
} from "@unbuilt/contracts";
import type { Simulation } from "@unbuilt/engine";
import type { ExperimentId } from "@unbuilt/persistence";
import { z } from "zod";

export const JobKind = z.enum(["simulation", "playback", "experiment"]);
export type JobKind = z.infer<typeof JobKind>;

export const JobState = z.enum(["queued", "running", "completed", "cancelled", "failed"]);
export type JobState = z.infer<typeof JobState>;

export const JobStatus = z
  .object({
    jobId: z.string(),
    kind: JobKind,
    status: JobState,
    scenarios: z.array(ScenarioRef),
    progress: z
      .object({ completed: z.number().int().nonnegative(), total: z.number().int().positive() })
      .strict(),
    runIds: z.array(z.string()),
    error: ErrorInfo.nullable(),
    /** Playback clock in ms; null for batch jobs. */
    timeMs: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type JobStatus = z.infer<typeof JobStatus>;

export interface Job {
  status: JobStatus;
  /** Model revision the job was started on. */
  readonly revision: number;
  readonly abort: AbortController;
  /** Interactive playback simulation (kind "playback" only). */
  readonly simulation: Simulation | null;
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
    simulation: Simulation | null = null,
  ): Job {
    const jobId = `job_${++this.next}`;
    const job: Job = {
      status: {
        jobId,
        kind,
        status: kind === "playback" ? "running" : "queued",
        scenarios: [...scenarios],
        progress: { completed: 0, total },
        runIds: [],
        error: null,
        timeMs: simulation ? simulation.now : null,
      },
      revision,
      abort: new AbortController(),
      simulation,
      done: Promise.resolve(),
      experiment: null,
      experimentId: null,
    };
    this.jobs.set(jobId, job);
    this.prune();
    return job;
  }

  get(jobId: string): Job {
    const job = this.jobs.get(jobId);
    if (!job) throw new UnbuiltError("not_found", `No job ${jobId}`);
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
    progress: { completed: snapshot.timeMs, total: snapshot.horizonMs },
    ...(snapshot.finished ? { status: "completed" as const } : {}),
  };
}
