import type { SessionEvent } from "@unbuilt/commands";
import type { ServerFrame } from "@unbuilt/contracts";

export interface PushTarget {
  readonly bufferedAmount: number;
  send(data: string): void;
}

export interface PushOptions {
  /** Max frames per second for snapshots and job progress, per job. */
  readonly hz: number;
  /** Above this many unsent bytes, throttled frames are dropped (latest-wins). */
  readonly maxBufferedBytes: number;
}

type Coalesced = Extract<SessionEvent, { type: "run.snapshot" | "job.progress" }>;
const coalesceKey = (e: SessionEvent): string | null =>
  e.type === "run.snapshot"
    ? `snap:${e.jobId}`
    : e.type === "job.progress"
      ? `prog:${e.job.jobId}`
      : null;

/**
 * Per-connection push channel. High-rate events (snapshots, job progress) are
 * coalesced per job and flushed at most `hz` times a second, keeping only the
 * newest; everything else is sent in order at once.
 */
export class PushChannel {
  private readonly pending = new Map<string, Coalesced>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly target: PushTarget;
  private readonly options: PushOptions;

  constructor(target: PushTarget, options: PushOptions) {
    this.target = target;
    this.options = options;
  }

  push(event: SessionEvent): void {
    const key = coalesceKey(event);
    if (key === null) {
      this.flush();
      this.send({ type: "event", event });
      return;
    }
    this.pending.set(key, event as Coalesced);
    this.timer ??= setInterval(() => this.flush(), Math.ceil(1000 / this.options.hz));
  }

  flush(): void {
    if (this.pending.size === 0) {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      return;
    }
    const batch = [...this.pending.values()];
    this.pending.clear();
    if (this.target.bufferedAmount > this.options.maxBufferedBytes) return;
    for (const event of batch) this.send({ type: "event", event });
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.pending.clear();
  }

  private send(frame: ServerFrame): void {
    this.target.send(JSON.stringify(frame));
  }
}
