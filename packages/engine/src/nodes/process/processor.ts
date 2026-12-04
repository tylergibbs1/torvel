import { type ObjectMetrics, STATION_STATES, type StationState } from "@torvel/contracts";
import { type EntityView, Phase, type SimContext, type SimEvent } from "../../context.ts";
import { Deque } from "../../deque.ts";
import type { EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import { sampleTiming } from "../../expr/index.ts";
import { rankOf } from "../../priority.ts";
import type { Pcg32 } from "../../rng.ts";
import { sampleTicks } from "../../sampling.ts";
import { StateClock, TimeWeighted } from "../../stats.ts";
import { either, type Waits } from "../../waits-for.ts";
import { type FailureHost, FailureProcess, type StopCause } from "../downtime.ts";
import { FlowNode, MS_TO_S } from "../flow-node.ts";
import type { PoolRuntime } from "../pool.ts";
import {
  type Claimant,
  type Lease,
  type ResourceArbiter,
  type ResourceClaim,
  shortOf,
} from "../resource-arbiter.ts";
import type { ShiftListener } from "../schedule.ts";
import { UnitCapacity } from "../unit-capacity.ts";

/** `setup`: changeover ticks to run once the units have arrived, before `total` of processing. */
type Working = {
  readonly entity: Entity;
  readonly lease: Lease;
  readonly total: number;
  readonly setup: number;
};

/**
 * A finished entity waiting to leave. It keeps the station's resource units
 * unless the station releases them at process end: a blocked entity without
 * its lease exists only under `releaseOn: "processEnd"`.
 */
type BlockedSlot =
  | {
      readonly status: "blocked";
      readonly releaseOn: "exit";
      readonly entity: Entity;
      readonly lease: Lease;
    }
  | { readonly status: "blocked"; readonly releaseOn: "processEnd"; readonly entity: Entity };

/** A slot first waits for moving units to arrive, then sets up for a changeover, then processes. */
type Stage = "travel" | "setup" | "process";

type Slot =
  | { readonly status: "idle" }
  | (Working & {
      readonly status: "processing";
      readonly stage: Stage;
      readonly endTime: number;
      readonly event: SimEvent;
    })
  | (Working & { readonly status: "paused"; readonly stage: Stage; readonly remaining: number })
  | BlockedSlot;

/**
 * Station with parallel slots. Accepts only when up, on shift, a slot is free
 * and the arbiter grants all required resources at once. Units are released
 * when processing ends or when the entity leaves (`releaseOn`). Finished
 * entities keep their slot until downstream accepts them. Failures follow the
 * station's `FailureProcess`es (random failures and planned maintenance).
 */
export class ProcessorNode extends FlowNode implements ShiftListener, Claimant, FailureHost {
  private readonly slots: Slot[];
  private readonly blockedSlots = new Deque<number>();
  /** Slots holding an entity (processing, paused or blocked). */
  private occupied = 0;
  private readonly units: UnitCapacity;
  private processing = 0;
  private settingUp = 0;
  private travelling = 0;
  /** Entity type the station started last: what a changeover is from. */
  private lastType: number | null = null;
  private readonly setupRng: Pcg32 | null;
  private onShift = true;
  private readonly busyUnits = new TimeWeighted(0);
  private readonly available = new TimeWeighted(0, 1);
  private readonly states = new StateClock<StationState>(STATION_STATES, "starved", 0);
  private readonly processRng: Pcg32;
  private readonly claim: ResourceClaim;
  /** Random failures and planned maintenance; the station is down while either holds it. */
  private readonly stops: readonly FailureProcess[];

  private readonly spec: EngineNodeOfKind<"processor">;

  constructor(
    ctx: SimContext,
    spec: EngineNodeOfKind<"processor">,
    pools: readonly PoolRuntime[],
    arbiter: ResourceArbiter,
  ) {
    super(ctx, spec.id, "processor", true);
    this.spec = spec;
    this.slots = Array.from({ length: spec.slots }, () => ({ status: "idle" }));
    this.units = new UnitCapacity(spec.slots);
    this.processRng = ctx.stream(spec.id, "process");
    this.setupRng = spec.setup === null ? null : ctx.stream(spec.id, "setup");
    this.claim = arbiter.claim(
      this,
      spec.resources.map((r) => {
        const pool = pools[r.pool];
        if (pool === undefined) throw new Error(`${spec.id}: unknown pool index ${r.pool}`);
        return { pool, quantity: r.quantity };
      }),
    );
    this.stops = [
      ...(spec.downtime === null ? [] : [new FailureProcess(ctx, this, spec.downtime, "failure")]),
      ...(spec.maintenance === null
        ? []
        : [new FailureProcess(ctx, this, spec.maintenance, "maintenance")]),
    ];
  }

  override start(): void {
    for (const s of this.stops) s.start();
  }

  private get down(): boolean {
    return this.stops.some((s) => s.isDown);
  }

  /** Up, not about to stop, on shift and with a free slot: everything but resources. */
  private get open(): boolean {
    return (
      this.stops.every((s) => s.accepting) && this.onShift && this.occupied < this.units.current
    );
  }

  canAccept(): boolean {
    return this.open && this.claim.canAcquire();
  }

  protected override refused(e: Entity): void {
    if (!this.open) return;
    const rule = this.spec.resourcePriority;
    this.claim.request(rule === null ? 0 : rankOf(rule, e), e.enteredAt);
    this.settle();
  }

  granted(): void {
    this.wakeUpstream();
  }

  waitingChanged(): void {
    this.recordState();
  }

  protected accept(e: Entity): void {
    const lease = this.claim.acquire();
    const index = this.slots.findIndex((s) => s.status === "idle");
    this.markEnter(e);
    this.occupied++;
    const total = sampleTiming(this.spec.processTime, this.processRng, e, this.ctx.now);
    const work = { entity: e, lease, total, setup: this.changeover(e.type) };
    if (lease.travel > 0) this.begin(index, work, lease.travel, "travel");
    else this.afterTravel(index, work);
    this.ctx.record("start", this.id, e);
    this.settle();
  }

  /** The units are here: set up if the type changed, else work. */
  private afterTravel(index: number, work: Working): void {
    if (work.setup > 0) {
      this.begin(index, work, work.setup, "setup");
      this.ctx.record("setup", this.id, work.entity);
    } else this.begin(index, work);
  }

  /** Setup ticks before an entity of `type`, after the type started last. */
  private changeover(type: number): number {
    const from = this.lastType;
    this.lastType = type;
    const time = from === null ? null : (this.spec.setup?.[from]?.[type] ?? null);
    return time === null || this.setupRng === null ? 0 : sampleTicks(time, this.setupRng);
  }

  private begin(index: number, work: Working, remaining = work.total, stage: Stage = "process") {
    const event = this.ctx.schedule(remaining, Phase.Departure, this, () => this.finish(index));
    this.slots[index] = { ...work, status: "processing", stage, endTime: event.time, event };
    this.count(stage, 1);
  }

  private count(stage: Stage, delta: 1 | -1): void {
    if (stage === "travel") this.travelling += delta;
    else if (stage === "setup") this.settingUp += delta;
    else {
      this.processing += delta;
      this.busyUnits.add(this.ctx.now, delta);
    }
  }

  private finish(index: number): void {
    const slot = this.slots[index];
    if (slot?.status !== "processing") return;
    if (slot.stage === "travel") {
      this.count("travel", -1);
      this.afterTravel(index, slot);
      this.settle();
      return;
    }
    if (slot.stage === "setup") {
      this.count("setup", -1);
      this.begin(index, slot);
      this.settle();
      return;
    }
    this.slots[index] = this.blocked(slot);
    this.processing--;
    this.busyUnits.add(this.ctx.now, -1);
    this.ctx.record("finish", this.id, slot.entity);
    if (this.blockedSlots.length === 0 && this.forward(slot.entity)) this.vacate(index);
    else this.blockedSlots.pushBack(index);
    this.settle();
  }

  private blocked({ entity, lease }: Working): BlockedSlot {
    switch (this.spec.releaseOn) {
      case "exit":
        return { status: "blocked", releaseOn: "exit", entity, lease };
      case "processEnd":
        this.claim.release(lease);
        return { status: "blocked", releaseOn: "processEnd", entity };
    }
  }

  private vacate(index: number): void {
    const slot = this.slots[index];
    this.slots[index] = { status: "idle" };
    this.occupied--;
    if (slot?.status === "blocked" && slot.releaseOn === "exit") this.claim.release(slot.lease);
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
    this.settle();
  }

  /**
   * Stuck when every slot holding an entity is blocked and it is up and on shift: it waits for
   * room for its first blocked entity, and, with a free slot, for the units it lacks.
   */
  waitsFor(): Waits {
    if (this.down || !this.onShift) return null;
    // A slot holding an entity that is not blocked is working or paused: it moves by itself.
    if (this.occupied > this.blockedSlots.length) return null;
    const parts = [];
    const first = this.blockedSlots.peekFront();
    if (first !== undefined) parts.push(this.roomFor(this.entityIn(first)));
    if (this.occupied < this.units.current && this.claim.waiting)
      parts.push(shortOf(this.claim.needs));
    return either(...parts);
  }

  private entityIn(index: number): Entity | undefined {
    const slot = this.slots[index];
    return slot === undefined || slot.status === "idle" ? undefined : slot.entity;
  }

  // ---------------------------------------------------------------- failures (FailureHost)

  isBusy(): boolean {
    return this.processing + this.settingUp + this.travelling > 0;
  }

  failurePending(): void {
    this.claim.withdraw();
    this.settle();
  }

  breakDown(preempt: boolean, cause: StopCause): void {
    const now = this.ctx.now;
    this.claim.withdraw();
    if (preempt) for (let i = 0; i < this.slots.length; i++) this.pause(i, now);
    this.ctx.record(cause === "failure" ? "fail" : "maintenanceStart", this.id, null);
    this.settle();
  }

  private pause(index: number, now: number): void {
    const slot = this.slots[index];
    if (slot?.status !== "processing") return;
    slot.event.cancelled = true;
    const { entity, lease, total, setup, stage } = slot;
    const remaining = slot.endTime - now;
    this.slots[index] = { status: "paused", entity, lease, total, setup, stage, remaining };
    this.count(stage, -1);
  }

  // ---------------------------------------------------------------- preemption (Resident)

  override freeze(e: Entity): void {
    const index = this.slots.findIndex((s) => s.status !== "idle" && s.entity === e);
    this.pause(index, this.ctx.now);
    this.settle();
  }

  override thaw(e: Entity): void {
    const index = this.slots.findIndex((s) => s.status !== "idle" && s.entity === e);
    const slot = this.slots[index];
    if (slot?.status === "paused" && !this.down) {
      const { entity, lease, total, setup } = slot;
      this.begin(index, { entity, lease, total, setup }, slot.remaining, slot.stage);
      this.settle();
    } else this.ctx.requestDispatch(this);
  }

  protected remove(e: Entity): void {
    const index = this.slots.findIndex((s) => s.status !== "idle" && s.entity === e);
    const slot = this.slots[index];
    if (slot === undefined || slot.status === "idle") return;
    if (slot.status === "processing") {
      slot.event.cancelled = true;
      this.count(slot.stage, -1);
    }
    if (slot.status === "blocked") this.blockedSlots.remove(index);
    this.slots[index] = { status: "idle" };
    this.occupied--;
    if (slot.status !== "blocked" || slot.releaseOn === "exit") this.claim.release(slot.lease);
    this.settle();
  }

  repaired(cause: StopCause): void {
    // Still held down by the other stop: paused work waits for that one too.
    if (!this.down)
      this.slots.forEach((slot, i) => {
        if (slot.status !== "paused" || slot.entity.reseizing !== null) return;
        const { entity, lease, total, setup } = slot;
        this.begin(i, { entity, lease, total, setup }, slot.remaining, slot.stage);
      });
    this.ctx.record(cause === "failure" ? "repair" : "maintenanceEnd", this.id, null);
    this.wakeUpstream();
    this.settle();
  }

  /**
   * Changes the number of slots now. Growing wakes upstream at once. Shrinking never
   * interrupts work: slots above the new count finish and empty, and no entity starts
   * until fewer slots than the new count are occupied.
   */
  setCapacity(units: number): void {
    const grew = units > this.units.current;
    this.units.set(this.ctx.now, units);
    while (this.slots.length < units) this.slots.push({ status: "idle" });
    if (grew) this.wakeUpstream();
    else if (!this.open) this.claim.withdraw();
    this.settle();
  }

  setShift(on: boolean): void {
    if (on === this.onShift) return;
    this.onShift = on;
    this.ctx.record(on ? "shiftOn" : "shiftOff", this.id, null);
    if (on) this.wakeUpstream();
    else this.claim.withdraw();
    this.settle();
  }

  state(): StationState {
    if (this.down) return "down";
    if (this.processing > 0) return "busy";
    if (this.settingUp > 0) return "setup";
    if (this.blockedSlots.length > 0) return "blocked";
    if (!this.onShift) return "offShift";
    // A paused slot while up holds an entity waiting to get preempted units back; a
    // travelling one waits for its units to walk over.
    if (this.claim.waiting || this.travelling > 0 || this.slots.some((s) => s.status === "paused"))
      return "waitingResource";
    return "starved";
  }

  /**
   * Lets the failure clock see the new busy status, then records the station
   * state; available = up and (on shift or finishing work past shift end).
   */
  private settle(): void {
    for (const s of this.stops) s.workChanged();
    this.recordState();
    const now = this.ctx.now;
    const up = !this.down;
    const available = up && (this.onShift || this.isBusy());
    this.available.set(now, available ? 1 : 0);
    this.units.available(now, available);
  }

  /** Time in each state follows `state()`; history hears of the change too. */
  private recordState(): void {
    this.states.set(this.ctx.now, this.state());
    this.ctx.changed(this);
  }

  contents(out: EntityView[]): void {
    const now = this.ctx.now;
    for (const slot of this.slots) {
      switch (slot.status) {
        case "processing":
          out.push({
            entity: slot.entity,
            activity: "processing",
            progress:
              slot.stage !== "process"
                ? 0
                : slot.total > 0
                  ? 1 - (slot.endTime - now) / slot.total
                  : 1,
          });
          break;
        case "paused":
          out.push({
            entity: slot.entity,
            activity: "processing",
            progress:
              slot.stage !== "process" ? 0 : slot.total > 0 ? 1 - slot.remaining / slot.total : 1,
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
    return this.units.current;
  }

  override resetStats(t: number): void {
    super.resetStats(t);
    this.busyUnits.reset(t);
    this.available.reset(t);
    this.states.reset(t);
    this.units.reset(t);
  }

  override metrics(now: number, windowMs: number): ObjectMetrics {
    const busyMs = this.busyUnits.integral(now);
    const availableMs = this.available.integral(now);
    return {
      ...super.metrics(now, windowMs),
      states: this.states.read(now, MS_TO_S),
      utilization: {
        capacity: this.units.reported(now),
        busyUnitSeconds: busyMs * MS_TO_S,
        availableSeconds: availableMs * MS_TO_S,
        calendar: windowMs > 0 ? busyMs / this.units.unitMs(now, windowMs) : null,
        scheduledAvailable:
          availableMs > 0 ? busyMs / this.units.scheduledMs(now, availableMs) : null,
      },
    };
  }
}
