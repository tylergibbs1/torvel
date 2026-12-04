import type { ObjectMetrics, ObjectState } from "@torvel/contracts";
import { NOT_RECORDED, type Observed, type SimContext } from "../context.ts";
import type { EnginePool } from "../engine-model.ts";
import { TimeWeighted } from "../stats.ts";
import { MS_TO_S } from "./flow-node.ts";
import type { Holding } from "./holdings.ts";
import type { ResourceArbiter } from "./resource-arbiter.ts";
import type { ShiftListener } from "./schedule.ts";

/**
 * Shared resource units, handed out by a `ResourceArbiter`. Off shift no new
 * units can be acquired; units in use stay with their holder until released.
 * Reserved units are granted but not yet taken (never longer than an instant).
 */
export class PoolRuntime implements ShiftListener, Observed {
  historySlot = NOT_RECORDED;
  private inUse = 0;
  private reserved = 0;
  private onShift = true;
  /** Holdings taken at a Seize that allows preemption, which a higher-ranked request may take. */
  readonly preemptible = new Set<Holding>();
  private acquisitions = 0;
  private releases = 0;
  private readonly busy = new TimeWeighted(0);
  private readonly available = new TimeWeighted(0, 1);

  private readonly ctx: SimContext;
  private readonly arbiter: ResourceArbiter;
  readonly spec: EnginePool;

  constructor(ctx: SimContext, spec: EnginePool, arbiter: ResourceArbiter) {
    this.ctx = ctx;
    this.spec = spec;
    this.arbiter = arbiter;
  }

  get id() {
    return this.spec.id;
  }

  get inUseNow(): number {
    return this.inUse;
  }

  /** Units in use: a pool's occupancy, as history records it. */
  get occupancyNow(): number {
    return this.inUse;
  }

  get onShiftNow(): boolean {
    return this.onShift;
  }

  /** Units that can be acquired right now. */
  free(): number {
    return this.onShift ? this.spec.capacity - this.inUse - this.reserved : 0;
  }

  reserve(quantity: number): void {
    this.reserved += quantity;
  }

  unreserve(quantity: number): void {
    this.reserved -= quantity;
  }

  acquire(quantity: number): void {
    this.inUse += quantity;
    this.acquisitions++;
    this.busy.set(this.ctx.now, this.inUse);
    this.ctx.changed(this);
  }

  release(quantity: number): void {
    this.inUse -= quantity;
    this.releases++;
    this.busy.set(this.ctx.now, this.inUse);
    this.ctx.changed(this);
  }

  setShift(on: boolean): void {
    if (on === this.onShift) return;
    this.onShift = on;
    this.available.set(this.ctx.now, on ? 1 : 0);
    this.ctx.changed(this);
    this.ctx.record(on ? "shiftOn" : "shiftOff", this.id, null);
    if (on) this.arbiter.grant();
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
      dropped: 0,
    };
  }
}
