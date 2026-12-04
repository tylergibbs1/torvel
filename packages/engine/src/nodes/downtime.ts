import type { ObjectId } from "@torvel/contracts";
import { type EventOwner, Phase, type SimContext, type SimEvent } from "../context.ts";
import type { EngineDowntime } from "../engine-model.ts";
import type { Pcg32 } from "../rng.ts";
import { sampleTicks } from "../sampling.ts";

/** Why a station stops: a random failure or planned maintenance. */
export type StopCause = "failure" | "maintenance";

const STREAMS: Readonly<Record<StopCause, readonly [string, string]>> = {
  failure: ["failure", "repair"],
  maintenance: ["maintenance", "maintenanceDuration"],
};

/** The station a failure process breaks and repairs. */
export interface FailureHost extends EventOwner {
  readonly id: ObjectId;
  /** At least one slot is processing. */
  isBusy(): boolean;
  /** A failure is due but work in progress may finish first; start no new work. */
  failurePending(): void;
  /** The station goes down. With `preempt`, work in progress is interrupted. */
  breakDown(preempt: boolean, cause: StopCause): void;
  repaired(cause: StopCause): void;
}

type Clock =
  | { readonly kind: "running"; readonly event: SimEvent }
  | { readonly kind: "paused"; readonly remaining: number };

type Condition =
  | { readonly kind: "up"; readonly clock: Clock }
  | { readonly kind: "finishing" }
  | { readonly kind: "down" };

/**
 * Alternating up and down periods for one station. While up, a clock runs
 * toward the next failure: in calendar time, or (busy clock) only while the
 * station processes. The host must call `workChanged` whenever its busy
 * status may have changed.
 */
export class FailureProcess {
  private condition: Condition = { kind: "down" };

  private readonly ctx: SimContext;
  private readonly host: FailureHost;
  private readonly spec: EngineDowntime;
  private readonly failureRng: Pcg32;
  private readonly repairRng: Pcg32;
  private readonly cause: StopCause;

  constructor(ctx: SimContext, host: FailureHost, spec: EngineDowntime, cause: StopCause) {
    this.ctx = ctx;
    this.host = host;
    this.spec = spec;
    this.cause = cause;
    const [due, repair] = STREAMS[cause];
    this.failureRng = ctx.stream(host.id, due);
    this.repairRng = ctx.stream(host.id, repair);
  }

  start(): void {
    this.condition = { kind: "up", clock: this.freshClock() };
  }

  /** Up and not waiting to fail: the station may start new work. */
  get accepting(): boolean {
    return this.condition.kind === "up";
  }

  get isDown(): boolean {
    return this.condition.kind === "down";
  }

  workChanged(): void {
    const c = this.condition;
    const busy = this.host.isBusy();
    if (c.kind === "finishing") {
      if (!busy) this.breakDown(false);
      return;
    }
    if (c.kind !== "up" || this.spec.clock !== "busy") return;
    if (busy && c.clock.kind === "paused") {
      this.condition = { kind: "up", clock: this.run(c.clock.remaining) };
    } else if (!busy && c.clock.kind === "running") {
      c.clock.event.cancelled = true;
      const remaining = c.clock.event.time - this.ctx.now;
      this.condition = { kind: "up", clock: { kind: "paused", remaining } };
    }
  }

  private freshClock(): Clock {
    const ttf = sampleTicks(this.spec.timeBetweenFailures, this.failureRng);
    return this.spec.clock === "calendar" || this.host.isBusy()
      ? this.run(ttf)
      : { kind: "paused", remaining: ttf };
  }

  private run(delay: number): Clock {
    const event = this.ctx.schedule(delay, Phase.Failure, this.host, () => this.due());
    return { kind: "running", event };
  }

  private due(): void {
    if (this.spec.preemption === "none" && this.host.isBusy()) {
      this.condition = { kind: "finishing" };
      this.host.failurePending();
      return;
    }
    this.breakDown(this.spec.preemption === "resume");
  }

  private breakDown(preempt: boolean): void {
    this.condition = { kind: "down" };
    const ttr = sampleTicks(this.spec.timeToRepair, this.repairRng);
    this.ctx.schedule(ttr, Phase.Failure, this.host, () => this.repair());
    this.host.breakDown(preempt, this.cause);
  }

  private repair(): void {
    this.condition = { kind: "up", clock: this.freshClock() };
    this.host.repaired(this.cause);
  }
}
