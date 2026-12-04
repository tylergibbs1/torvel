import { type EventOwner, NOT_RECORDED, Phase, type SimContext } from "../context.ts";
import type { EngineInterval, EngineSchedule } from "../engine-model.ts";
import type { Mover, WaitsFor } from "../waits-for.ts";

export interface ShiftListener extends Mover {
  /** `capacity`: pool units on duty while on (null: all of them). */
  setShift(on: boolean, capacity: number | null): void;
}

interface Duty {
  readonly on: boolean;
  readonly capacity: number | null;
}

const OFF: Duty = { on: false, capacity: null };
const covers = (i: EngineInterval, t: number) => i.start <= t && t < i.end;

/**
 * Drives a repeating shift calendar with breaks and dated exceptions, telling
 * listeners when work starts and stops and how many pool units are on duty.
 */
export class ScheduleRuntime implements EventOwner {
  historySlot = NOT_RECORDED;
  private readonly listeners: ShiftListener[] = [];
  /** Positions within the cycle where the duty may change. */
  private readonly boundaries: readonly number[];
  /** Absolute times where an exception begins or ends. */
  private readonly dated: readonly number[];
  private readonly alwaysOn: boolean;
  private duty: Duty = { on: true, capacity: null };

  private readonly ctx: SimContext;
  private readonly spec: EngineSchedule;

  get id(): string {
    return this.spec.id;
  }

  constructor(ctx: SimContext, spec: EngineSchedule) {
    this.ctx = ctx;
    this.spec = spec;
    const points = new Set<number>();
    let onLength = 0;
    for (const s of [...spec.shifts, ...spec.breaks]) {
      points.add(s.start % spec.cycle);
      points.add(s.end % spec.cycle);
    }
    for (const s of spec.shifts) onLength += s.end - s.start;
    this.boundaries = [...points].sort((a, b) => a - b);
    this.dated = [...new Set(spec.exceptions.flatMap((e) => [e.start, e.end]))].sort(
      (a, b) => a - b,
    );
    this.alwaysOn =
      onLength >= spec.cycle &&
      spec.breaks.length === 0 &&
      spec.exceptions.length === 0 &&
      spec.shifts.every((s) => s.capacity === null);
  }

  subscribe(listener: ShiftListener): void {
    this.listeners.push(listener);
  }

  /** A shift change moves whatever its listeners' events would. */
  waiters(): readonly WaitsFor[] | null {
    const out: WaitsFor[] = [];
    for (const l of this.listeners) {
      const w = l.waiters();
      if (w === null) return null;
      out.push(...w);
    }
    return out;
  }

  start(): void {
    if (this.alwaysOn) return;
    this.apply(this.dutyAt(0));
    this.scheduleNext();
  }

  private dutyAt(t: number): Duty {
    if (this.spec.exceptions.some((e) => covers(e, t))) return OFF;
    const pos = t % this.spec.cycle;
    if (this.spec.breaks.some((b) => covers(b, pos))) return OFF;
    const shift = this.spec.shifts.find((s) => covers(s, pos));
    return shift === undefined ? OFF : { on: true, capacity: shift.capacity };
  }

  private apply(duty: Duty): void {
    if (duty.on === this.duty.on && duty.capacity === this.duty.capacity) return;
    this.duty = duty;
    for (const l of this.listeners) l.setShift(duty.on, duty.capacity);
  }

  private scheduleNext(): void {
    const now = this.ctx.now;
    const cycle = this.spec.cycle;
    const cycleStart = Math.floor(now / cycle) * cycle;
    const pos = now - cycleStart;
    const next = this.boundaries.find((b) => b > pos);
    const cyclic =
      next === undefined ? cycleStart + cycle + (this.boundaries[0] ?? 0) : cycleStart + next;
    const at = Math.min(cyclic, this.dated.find((d) => d > now) ?? Number.POSITIVE_INFINITY);
    this.ctx.schedule(at - now, Phase.Failure, this, () => {
      this.apply(this.dutyAt(this.ctx.now));
      this.scheduleNext();
    });
  }
}
