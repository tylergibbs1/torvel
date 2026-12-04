import type { ObjectMetrics, ObjectState } from "@torvel/contracts";
import { NOT_RECORDED, type Observed, Phase, type SimContext } from "../context.ts";
import type { EnginePool } from "../engine-model.ts";
import { TimeWeighted } from "../stats.ts";
import type { Wait, WaitsFor } from "../waits-for.ts";
import { MS_TO_S } from "./flow-node.ts";
import type { Holding } from "./holdings.ts";
import type { Claimant, ResourceArbiter } from "./resource-arbiter.ts";
import type { ShiftListener } from "./schedule.ts";
import { UnitCapacity } from "./unit-capacity.ts";
import { Walks } from "./walks.ts";

/**
 * Shared resource units, handed out by a `ResourceArbiter`. Only units on duty
 * can be acquired: all of them on shift unless the shift says fewer, none off
 * shift. Units in use stay with their holder until released, even past the
 * end of a shift. Reserved units are granted but not yet taken (never longer
 * than an instant). Units of a pool with movement walk to the Service that
 * takes them, and stay in use while they walk home afterwards; preempted ones
 * walk straight on from where they were taken.
 */
export class PoolRuntime implements ShiftListener, Observed {
  historySlot = NOT_RECORDED;
  private inUse = 0;
  private reserved = 0;
  private onDuty: number;
  /** Holdings taken at a Seize that allows preemption, which a higher-ranked request may take. */
  readonly preemptible = new Set<Holding>();
  /** Every holding of this pool's units taken at a Seize, wherever its entity is now. */
  readonly holdings = new Set<Holding>();
  /** Units stations hold for the entity they work on, by station. */
  private readonly leases = new Map<Claimant, number>();
  private acquisitions = 0;
  private releases = 0;
  private readonly busy = new TimeWeighted(0);
  private readonly available = new TimeWeighted(0, 1);
  private readonly dutyUnits: TimeWeighted;
  private readonly walks: Walks | null;
  /** With movement: units to retire as they come free, after the pool shrank. */
  private owed = 0;
  /** Units the pool has (a hybrid run may change them); a shift may put fewer on duty. */
  private readonly units: UnitCapacity;
  private shift: { readonly on: boolean; readonly capacity: number | null } = {
    on: true,
    capacity: null,
  };

  private readonly ctx: SimContext;
  private readonly arbiter: ResourceArbiter;
  readonly spec: EnginePool;

  constructor(ctx: SimContext, spec: EnginePool, arbiter: ResourceArbiter) {
    this.ctx = ctx;
    this.spec = spec;
    this.arbiter = arbiter;
    this.onDuty = spec.capacity;
    this.dutyUnits = new TimeWeighted(0, spec.capacity);
    this.walks = spec.movement === null ? null : new Walks(spec.movement, spec.capacity);
    this.units = new UnitCapacity(spec.capacity);
  }

  /**
   * Changes the number of units now. Units in use stay with their holders; past the new
   * count they are retired when released. Added units are granted to waiting claims at once.
   * With movement, added units start at home, and a drop retires idle units at once (those
   * at home first) and the rest as they come free: where they finish if they stay there,
   * or once they have walked home.
   */
  setCapacity(units: number): void {
    const was = this.units.current;
    this.units.set(this.ctx.now, units);
    if (this.walks !== null) {
      if (units > was) {
        // Units not yet retired are kept before any are hired.
        const kept = Math.min(this.owed, units - was);
        this.owed -= kept;
        this.walks.hire(units - was - kept);
      } else {
        this.owed += was - units;
        this.retireIdle();
      }
    }
    this.setShift(this.shift.on, this.shift.capacity);
  }

  /** Retires idle units the pool still owes after shrinking. */
  private retireIdle(): void {
    if (this.walks !== null && this.owed > 0) this.owed -= this.walks.retire(this.owed);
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
    return this.onDuty > 0;
  }

  /** Units that can be acquired right now. */
  free(): number {
    return Math.max(0, this.onDuty - this.inUse - this.reserved);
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

  /** Units coming back or a new count move whoever waits for them. */
  waiters(): readonly WaitsFor[] {
    return this.arbiter.waitingFor(this);
  }

  /** `quantity` units go to `station` for the entity it works on, until `takeBack`. */
  lend(station: Claimant, quantity: number): void {
    this.leases.set(station, (this.leases.get(station) ?? 0) + quantity);
  }

  takeBack(station: Claimant, quantity: number): void {
    const left = (this.leases.get(station) ?? 0) - quantity;
    if (left > 0) this.leases.set(station, left);
    else this.leases.delete(station);
  }

  /**
   * Whoever holds units now, any one of whom may give some back by moving on; null when units
   * may come free without any holder moving (some walk home, or a shift changes how many).
   */
  holders(): readonly Wait[] | null {
    if (this.spec.schedule !== null || (this.walks?.walking.current ?? 0) > 0) return null;
    const out: Wait[] = [];
    for (const station of this.leases.keys())
      out.push({ kind: "units", on: station, pool: this.id });
    for (const h of this.holdings) {
      const at = h.owner.location;
      if (at !== null) out.push({ kind: "units", on: at, pool: this.id });
    }
    return out;
  }

  /** Sends `quantity` units just acquired for `at` there; the ticks until the last arrives. */
  dispatch(quantity: number, at: string): number {
    if (this.walks === null) return 0;
    let longest = 0;
    for (const { from, ticks } of this.walks.send(quantity, at)) {
      longest = Math.max(longest, ticks);
      this.walk(from, at, ticks, 1, () => {});
    }
    return longest;
  }

  /** Gives back `quantity` units used at `at`; with movement they may walk home first. */
  releaseFrom(quantity: number, at: string): void {
    const walks = this.walks;
    const back = walks?.leave(quantity, at) ?? 0;
    if (walks === null || back === 0) {
      this.retireIdle();
      this.release(quantity);
      return;
    }
    this.walk(at, walks.home, back, quantity, () => {
      walks.arrivedHome(quantity);
      this.retireIdle();
      this.release(quantity);
      this.arbiter.grant();
    });
  }

  /**
   * Gives back `quantity` units preempted at `at`: free at once, and with movement idle
   * there, so the preempting request sends them on from where they stand.
   */
  releaseAt(quantity: number, at: string): void {
    this.walks?.stand(quantity, at);
    this.release(quantity);
  }

  /** `units` walk from `from` to `to` for `ticks`, then `arrive`. */
  private walk(from: string, to: string, ticks: number, units: number, arrive: () => void): void {
    if (ticks === 0 || this.walks === null) {
      arrive();
      return;
    }
    for (let u = 0; u < units; u++) this.ctx.walked(this.id, from, to, ticks);
    const walking = this.walks.walking;
    walking.add(this.ctx.now, units);
    this.ctx.schedule(ticks, Phase.Departure, this, () => {
      walking.add(this.ctx.now, -units);
      arrive();
    });
  }

  release(quantity: number): void {
    this.inUse -= quantity;
    this.releases++;
    this.busy.set(this.ctx.now, this.inUse);
    this.ctx.changed(this);
  }

  setShift(on: boolean, capacity: number | null): void {
    this.shift = { on, capacity };
    const duty = on ? (capacity ?? this.units.current) : 0;
    if (duty === this.onDuty) return;
    const was = this.onDuty;
    this.onDuty = duty;
    const now = this.ctx.now;
    this.available.set(now, on ? 1 : 0);
    this.dutyUnits.set(now, duty);
    this.ctx.changed(this);
    if (was > 0 !== on) this.ctx.record(on ? "shiftOn" : "shiftOff", this.id, null);
    if (duty > was) this.arbiter.grant();
  }

  state(): ObjectState {
    if (this.inUse > 0) return "busy";
    return this.onDuty > 0 ? "idle" : "offShift";
  }

  resetStats(t: number): void {
    this.acquisitions = 0;
    this.releases = 0;
    this.busy.reset(t);
    this.available.reset(t);
    this.dutyUnits.reset(t);
    this.units.reset(t);
    this.walks?.walking.reset(t);
  }

  metrics(now: number, windowMs: number): ObjectMetrics {
    const unitMs = this.units.unitMs(now, windowMs);
    const busyMs = this.busy.integral(now);
    const availableMs = this.available.integral(now);
    const dutyMs = this.dutyUnits.integral(now);
    return {
      kind: "resourcePool",
      entered: this.acquisitions,
      exited: this.releases,
      occupancy: this.busy.stat(now),
      timeInObject: null,
      states: null,
      utilization: {
        capacity: this.units.reported(now),
        busyUnitSeconds: busyMs * MS_TO_S,
        availableSeconds: availableMs * MS_TO_S,
        calendar: unitMs > 0 ? busyMs / unitMs : null,
        scheduledAvailable: dutyMs > 0 ? busyMs / dutyMs : null,
        ...(this.walks === null
          ? {}
          : {
              travel: unitMs > 0 ? this.walks.walking.integral(now) / unitMs : null,
            }),
      },
      dropped: 0,
      timedOut: 0,
    };
  }
}
