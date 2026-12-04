import { TimeWeighted } from "../stats.ts";

/** The most units a hybrid run may give a station or pool (the model's own limit). */
export const MAX_UNITS = 10_000;

/**
 * How many units a station or resource pool has, over time. A hybrid run can change it
 * (docs/hybrid-time.md, capacity couplings); utilization then divides busy unit-time by
 * the unit-time the object had, instead of by a fixed capacity times the window. While the
 * count never changes, every figure is the fixed-capacity one, bit for bit.
 */
export class UnitCapacity {
  private units: number;
  private varied = false;
  private on = true;
  private readonly total: TimeWeighted;
  /** Units while available (up, on shift): the denominator of scheduled utilization. */
  private readonly scheduled: TimeWeighted;

  constructor(units: number) {
    this.units = units;
    this.total = new TimeWeighted(0, units);
    this.scheduled = new TimeWeighted(0, units);
  }

  get current(): number {
    return this.units;
  }

  set(t: number, units: number): void {
    this.units = units;
    this.varied = true;
    this.total.set(t, units);
    this.scheduled.set(t, this.on ? units : 0);
  }

  /** Whether the object can work now (up and on shift, or finishing work). */
  available(t: number, on: boolean): void {
    this.on = on;
    this.scheduled.set(t, on ? this.units : 0);
  }

  reset(t: number): void {
    this.total.reset(t);
    this.scheduled.reset(t);
  }

  /** The capacity metrics report: the count, or the most units it had once it changed. */
  reported(now: number): number {
    return this.varied ? this.total.stat(now).max : this.units;
  }

  /** Unit-time over the window: capacity × window, or the integral once it changed. */
  unitMs(now: number, windowMs: number): number {
    return this.varied ? this.total.integral(now) : this.units * windowMs;
  }

  /** Unit-time while available: capacity × `availableMs`, or the integral once it changed. */
  scheduledMs(now: number, availableMs: number): number {
    return this.varied ? this.scheduled.integral(now) : this.units * availableMs;
  }
}
