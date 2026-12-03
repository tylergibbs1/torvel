import { type ObjectMetrics, STATION_STATES, type StationState } from "@unbuilt/contracts";
import { type EntityView, Phase, type SimContext, type SimEvent } from "../context.ts";
import { Deque } from "../deque.ts";
import type { EngineNodeOfKind } from "../engine-model.ts";
import type { Entity } from "../entity.ts";
import type { Pcg32 } from "../rng.ts";
import { sampleTicks } from "../sampling.ts";
import { StateClock, TimeWeighted } from "../stats.ts";
import { FlowNode, MS_TO_S } from "./flow-node.ts";
import type { PoolRuntime, ResourceWaiter } from "./pool.ts";
import type { ShiftListener } from "./schedule.ts";

type Slot =
  | { status: "idle" }
  | { status: "processing"; entity: Entity; total: number; endTime: number; event: SimEvent }
  | { status: "paused"; entity: Entity; total: number; remaining: number }
  | { status: "blocked"; entity: Entity };

/**
 * Station with parallel slots. Accepts only when up, on shift, a slot is free
 * and all required resources are available (acquired atomically, released when
 * processing ends). Finished entities keep their slot until downstream accepts.
 * Failures pause processing; repair resumes it with the remaining time.
 */
export class ProcessorNode extends FlowNode implements ShiftListener, ResourceWaiter {
  private readonly slots: Slot[];
  private readonly blockedSlots = new Deque<number>();
  private freeSlots: number;
  private processing = 0;
  private up = true;
  private onShift = true;
  private waitingResource = false;
  private readonly busyUnits = new TimeWeighted(0);
  private readonly available = new TimeWeighted(0, 1);
  private readonly states = new StateClock<StationState>(STATION_STATES, "starved", 0);
  private readonly processRng: Pcg32;
  private readonly failureRng: Pcg32;
  private readonly repairRng: Pcg32;
  private readonly requirements: readonly { pool: PoolRuntime; quantity: number }[];

  private readonly spec: EngineNodeOfKind<"processor">;

  constructor(ctx: SimContext, spec: EngineNodeOfKind<"processor">, pools: readonly PoolRuntime[]) {
    super(ctx, spec.id, "processor", true);
    this.spec = spec;
    this.slots = Array.from({ length: spec.slots }, () => ({ status: "idle" }));
    this.freeSlots = spec.slots;
    this.processRng = ctx.stream(spec.id, "process");
    this.failureRng = ctx.stream(spec.id, "failure");
    this.repairRng = ctx.stream(spec.id, "repair");
    this.requirements = spec.resources.map((r) => {
      const pool = pools[r.pool];
      if (pool === undefined) throw new Error(`${spec.id}: unknown pool index ${r.pool}`);
      return { pool, quantity: r.quantity };
    });
  }

  override start(): void {
    this.scheduleFailure();
  }

  canAccept(): boolean {
    return this.up && this.onShift && this.freeSlots > 0 && this.resourcesAvailable();
  }

  private resourcesAvailable(): boolean {
    for (const r of this.requirements) if (r.pool.free() < r.quantity) return false;
    return true;
  }

  protected override refused(): void {
    if (!(this.up && this.onShift && this.freeSlots > 0)) return;
    for (const r of this.requirements) if (r.pool.free() < r.quantity) r.pool.wait(this);
    this.waitingResource = true;
    this.refresh();
  }

  resourcesFreed(): void {
    this.waitingResource = false;
    this.wakeUpstream();
    this.refresh();
  }

  protected accept(e: Entity): void {
    const ctx = this.ctx;
    for (const r of this.requirements) r.pool.acquire(r.quantity);
    const index = this.slots.findIndex((s) => s.status === "idle");
    this.markEnter(e);
    this.freeSlots--;
    this.waitingResource = false;
    this.begin(index, e, sampleTicks(this.spec.processTime, this.processRng));
    ctx.record("start", this.id, e);
    this.refresh();
  }

  private begin(index: number, entity: Entity, remaining: number, total = remaining): void {
    const event = this.ctx.schedule(remaining, Phase.Departure, this.id, () => this.finish(index));
    this.slots[index] = { status: "processing", entity, total, endTime: event.time, event };
    this.processing++;
    this.busyUnits.add(this.ctx.now, 1);
  }

  private finish(index: number): void {
    const slot = this.slots[index];
    if (slot?.status !== "processing") return;
    const e = slot.entity;
    this.slots[index] = { status: "blocked", entity: e };
    this.processing--;
    this.busyUnits.add(this.ctx.now, -1);
    this.ctx.record("finish", this.id, e);
    for (const r of this.requirements) r.pool.release(r.quantity);
    if (this.blockedSlots.length === 0 && this.forward(e)) this.vacate(index);
    else this.blockedSlots.pushBack(index);
    this.refresh();
  }

  private vacate(index: number): void {
    this.slots[index] = { status: "idle" };
    this.freeSlots++;
    this.wakeUpstream();
  }

  override dispatch(): void {
    for (;;) {
      const index = this.blockedSlots.peekFront();
      if (index === undefined) break;
      const slot = this.slots[index];
      if (slot?.status !== "blocked" || !this.forward(slot.entity)) break;
      this.blockedSlots.popFront();
      this.vacate(index);
    }
    this.refresh();
  }

  private scheduleFailure(): void {
    const d = this.spec.downtime;
    if (d === null) return;
    const ttf = sampleTicks(d.timeBetweenFailures, this.failureRng);
    this.ctx.schedule(ttf, Phase.Failure, this.id, () => this.fail());
  }

  private fail(): void {
    const d = this.spec.downtime;
    if (d === null) return;
    const now = this.ctx.now;
    this.up = false;
    this.slots.forEach((slot, i) => {
      if (slot.status !== "processing") return;
      slot.event.cancelled = true;
      this.slots[i] = {
        status: "paused",
        entity: slot.entity,
        total: slot.total,
        remaining: slot.endTime - now,
      };
      this.processing--;
      this.busyUnits.add(now, -1);
    });
    this.ctx.record("fail", this.id, null);
    const ttr = sampleTicks(d.timeToRepair, this.repairRng);
    this.ctx.schedule(ttr, Phase.Failure, this.id, () => this.repair());
    this.refresh();
  }

  private repair(): void {
    this.up = true;
    this.slots.forEach((slot, i) => {
      if (slot.status === "paused") this.begin(i, slot.entity, slot.remaining, slot.total);
    });
    this.ctx.record("repair", this.id, null);
    this.scheduleFailure();
    this.wakeUpstream();
    this.refresh();
  }

  setShift(on: boolean): void {
    if (on === this.onShift) return;
    this.onShift = on;
    this.ctx.record(on ? "shiftOn" : "shiftOff", this.id, null);
    if (on) this.wakeUpstream();
    this.refresh();
  }

  state(): StationState {
    if (!this.up) return "down";
    if (this.processing > 0) return "busy";
    if (this.blockedSlots.length > 0) return "blocked";
    if (!this.onShift) return "offShift";
    return this.waitingResource ? "waitingResource" : "starved";
  }

  /** Records the station state; available = up and (on shift or finishing work past shift end). */
  private refresh(): void {
    const now = this.ctx.now;
    this.states.set(now, this.state());
    this.available.set(now, this.up && (this.onShift || this.processing > 0) ? 1 : 0);
  }

  contents(out: EntityView[]): void {
    const now = this.ctx.now;
    for (const slot of this.slots) {
      switch (slot.status) {
        case "processing":
          out.push({
            entity: slot.entity,
            activity: "processing",
            progress: slot.total > 0 ? 1 - (slot.endTime - now) / slot.total : 1,
          });
          break;
        case "paused":
          out.push({
            entity: slot.entity,
            activity: "processing",
            progress: slot.total > 0 ? 1 - slot.remaining / slot.total : 1,
          });
          break;
        case "blocked":
          out.push({ entity: slot.entity, activity: "blocked", progress: null });
          break;
        case "idle":
          break;
      }
    }
  }

  capacity(): number | null {
    return this.spec.slots;
  }

  override resetStats(t: number): void {
    super.resetStats(t);
    this.busyUnits.reset(t);
    this.available.reset(t);
    this.states.reset(t);
  }

  override metrics(now: number, windowMs: number): ObjectMetrics {
    const cap = this.spec.slots;
    const busyMs = this.busyUnits.integral(now);
    const availableMs = this.available.integral(now);
    return {
      ...super.metrics(now, windowMs),
      states: this.states.read(now, MS_TO_S),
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
