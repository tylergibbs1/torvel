import type { ObjectMetrics, ObjectState } from "@unbuilt/contracts";
import type { SimContext } from "../context.ts";
import type { EnginePool } from "../engine-model.ts";
import { TimeWeighted } from "../stats.ts";
import { MS_TO_S } from "./flow-node.ts";
import type { ShiftListener } from "./schedule.ts";

/** Told when units become available again. */
export interface ResourceWaiter {
  resourcesFreed(): void;
}

/**
 * Shared resource units. Off shift no new units can be acquired; units in use
 * stay with their holder until released.
 */
export class PoolRuntime implements ShiftListener {
  private inUse = 0;
  private onShift = true;
  private waiters: ResourceWaiter[] = [];
  private acquisitions = 0;
  private releases = 0;
  private readonly busy = new TimeWeighted(0);
  private readonly available = new TimeWeighted(0, 1);

  private readonly ctx: SimContext;
  readonly spec: EnginePool;

  constructor(ctx: SimContext, spec: EnginePool) {
    this.ctx = ctx;
    this.spec = spec;
  }

  get id() {
    return this.spec.id;
  }

  get inUseNow(): number {
    return this.inUse;
  }

  /** Units that can be acquired right now. */
  free(): number {
    return this.onShift ? this.spec.capacity - this.inUse : 0;
  }

  acquire(quantity: number): void {
    this.inUse += quantity;
    this.acquisitions++;
    this.busy.set(this.ctx.now, this.inUse);
  }

  release(quantity: number): void {
    this.inUse -= quantity;
    this.releases++;
    this.busy.set(this.ctx.now, this.inUse);
    this.wake();
  }

  wait(w: ResourceWaiter): void {
    if (!this.waiters.includes(w)) this.waiters.push(w);
  }

  setShift(on: boolean): void {
    if (on === this.onShift) return;
    this.onShift = on;
    this.available.set(this.ctx.now, on ? 1 : 0);
    this.ctx.record(on ? "shiftOn" : "shiftOff", this.id, null);
    if (on) this.wake();
  }

  private wake(): void {
    if (this.waiters.length === 0) return;
    const waiters = this.waiters;
    this.waiters = [];
    for (const w of waiters) w.resourcesFreed();
  }

  state(): ObjectState {
    if (this.inUse > 0) return "busy";
    return this.onShift ? "idle" : "offShift";
  }

  resetStats(t: number): void {
    this.acquisitions = 0;
    this.releases = 0;
    this.busy.reset(t);
    this.available.reset(t);
  }

  metrics(now: number, windowMs: number): ObjectMetrics {
    const cap = this.spec.capacity;
    const busyMs = this.busy.integral(now);
    const availableMs = this.available.integral(now);
    return {
      kind: "resourcePool",
      entered: this.acquisitions,
      exited: this.releases,
      occupancy: this.busy.stat(now),
      timeInObject: null,
      states: null,
      utilization: {
        capacity: cap,
        busyUnitSeconds: busyMs * MS_TO_S,
        availableSeconds: availableMs * MS_TO_S,
        calendar: windowMs > 0 ? busyMs / (cap * windowMs) : null,
        scheduledAvailable: availableMs > 0 ? busyMs / (cap * availableMs) : null,
      },
    };
  }
}
