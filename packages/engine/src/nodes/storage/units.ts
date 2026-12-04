import type { ObjectId, ObjectMetrics } from "@torvel/contracts";
import { type EventOwner, Phase, type SimContext } from "../../context.ts";
import { roundHalfEven } from "../../rounding.ts";
import { TimeWeighted } from "../../stats.ts";
import { MS_TO_S } from "../flow-node.ts";

/** A place in an object's own metres: along, across and up. */
export type Point3 = readonly [number, number, number];

/**
 * One step of a unit's job: `ticks` long, travelling or not. `move` records the device's motion
 * (crane, cabin); `after` runs when the step ends, before the next starts.
 */
export interface Leg {
  readonly ticks: number;
  readonly travel: boolean;
  readonly move?: { readonly unit: number; readonly from: Point3; readonly to: Point3 };
  readonly after?: () => void;
}

/**
 * The units of a storage-family object (handling units, pickers, cranes, a cabin): how many are
 * on a job and how many travel, for utilization and travel share, and the steps of each job.
 */
export class UnitUse {
  private readonly busy = new TimeWeighted(0);
  private readonly moving = new TimeWeighted(0);
  /** Steps scheduled and not yet over: an event of the owner's own still to come. */
  private scheduled = 0;
  private readonly ctx: SimContext;
  private readonly owner: EventOwner & { readonly id: ObjectId };
  readonly count: number;

  constructor(ctx: SimContext, owner: EventOwner & { readonly id: ObjectId }, count: number) {
    this.ctx = ctx;
    this.owner = owner;
    this.count = count;
  }

  get inUse(): number {
    return this.busy.current;
  }

  /** Whether a step of some job is still to end. */
  get running(): boolean {
    return this.scheduled > 0;
  }

  get free(): number {
    return this.count - this.busy.current;
  }

  /** A unit starts a job. */
  begin(): void {
    this.busy.add(this.ctx.now, 1);
  }

  /** A unit is free again. */
  end(): void {
    this.busy.add(this.ctx.now, -1);
  }

  /** Runs `legs` one after another, then `done`. Zero-length steps take no event. */
  run(legs: readonly Leg[], done: () => void): void {
    const step = (i: number): void => {
      const leg = legs[i];
      if (leg === undefined) {
        done();
        return;
      }
      if (leg.move)
        this.ctx.moved(this.owner.id, leg.move.unit, leg.move.from, leg.move.to, leg.ticks);
      const finish = () => {
        if (leg.ticks > 0) this.scheduled--;
        if (leg.travel && leg.ticks > 0) this.moving.add(this.ctx.now, -1);
        leg.after?.();
        step(i + 1);
      };
      if (leg.ticks === 0) {
        finish();
        return;
      }
      if (leg.travel) this.moving.add(this.ctx.now, 1);
      this.scheduled++;
      this.ctx.schedule(leg.ticks, Phase.Departure, this.owner, finish);
    };
    step(0);
  }

  reset(t: number): void {
    this.busy.reset(t);
    this.moving.reset(t);
  }

  /** `base` with the units' utilization and travel share over the window. */
  metrics(base: ObjectMetrics, now: number, windowMs: number): ObjectMetrics {
    const unitMs = this.count * windowMs;
    const busyMs = this.busy.integral(now);
    return {
      ...base,
      utilization: {
        capacity: this.count,
        busyUnitSeconds: busyMs * MS_TO_S,
        availableSeconds: windowMs * MS_TO_S,
        calendar: unitMs > 0 ? busyMs / unitMs : null,
        scheduledAvailable: unitMs > 0 ? busyMs / unitMs : null,
        travel: unitMs > 0 ? this.moving.integral(now) / unitMs : null,
      },
    };
  }
}

/** Seconds of travel as whole milliseconds, rounded half to even. */
export const tripTicks = (seconds: number): number => roundHalfEven(seconds * 1000);
