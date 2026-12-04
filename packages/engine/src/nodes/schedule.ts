import { type EventOwner, NOT_RECORDED, Phase, type SimContext } from "../context.ts";
import type { EngineSchedule } from "../engine-model.ts";

export interface ShiftListener {
  setShift(on: boolean): void;
}

/** Drives a repeating shift calendar, telling listeners when work starts and stops. */
export class ScheduleRuntime implements EventOwner {
  historySlot = NOT_RECORDED;
  private readonly listeners: ShiftListener[] = [];
  private readonly boundaries: readonly number[];
  private readonly alwaysOn: boolean;
  private on = true;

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
    for (const s of spec.shifts) {
      points.add(s.start % spec.cycle);
      points.add(s.end % spec.cycle);
      onLength += s.end - s.start;
    }
    this.boundaries = [...points].sort((a, b) => a - b);
    this.alwaysOn = onLength >= spec.cycle;
  }

  subscribe(listener: ShiftListener): void {
    this.listeners.push(listener);
  }

  start(): void {
    if (this.alwaysOn) return;
    this.apply(this.isOnAt(0));
    this.scheduleNext();
  }

  private isOnAt(t: number): boolean {
    const pos = t % this.spec.cycle;
    return this.spec.shifts.some((s) => s.start <= pos && pos < s.end);
  }

  private apply(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    for (const l of this.listeners) l.setShift(on);
  }

  private scheduleNext(): void {
    const now = this.ctx.now;
    const cycle = this.spec.cycle;
    const cycleStart = Math.floor(now / cycle) * cycle;
    const pos = now - cycleStart;
    const next = this.boundaries.find((b) => b > pos);
    const at =
      next === undefined ? cycleStart + cycle + (this.boundaries[0] ?? 0) : cycleStart + next;
    this.ctx.schedule(at - now, Phase.Failure, this, () => {
      this.apply(this.isOnAt(this.ctx.now));
      this.scheduleNext();
    });
  }
}
