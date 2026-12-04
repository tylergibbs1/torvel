import { SECONDS_PER_UNIT, type TimeUnit } from "./distribution.ts";
import type { Duration, WorkSchedule } from "./types.ts";

/** A schedule's times as plain numbers in one unit (the cycle's), as its tables show them. */
export interface ScheduleTable {
  unit: TimeUnit;
  cycle: number;
  shifts: readonly { start: number; end: number; capacity: number | null }[];
  breaks: readonly { start: number; end: number }[];
  exceptions: readonly { start: number; end: number }[];
}

const inUnit = (d: Duration, unit: TimeUnit) =>
  Number(((d.value * SECONDS_PER_UNIT[d.unit]) / SECONDS_PER_UNIT[unit]).toPrecision(12));

export function scheduleTable(s: WorkSchedule): ScheduleTable {
  const unit = s.cycle.unit;
  const span = (x: { start: Duration; end: Duration }) => ({
    start: inUnit(x.start, unit),
    end: inUnit(x.end, unit),
  });
  return {
    unit,
    cycle: s.cycle.value,
    shifts: s.shifts.map((x) => ({ ...span(x), capacity: x.capacity })),
    breaks: s.breaks.map(span),
    exceptions: s.exceptions.map(span),
  };
}

export function tableSchedule(t: ScheduleTable, s: WorkSchedule): WorkSchedule {
  const d = (value: number): Duration => ({ value, unit: t.unit });
  const span = (x: { start: number; end: number }) => ({ start: d(x.start), end: d(x.end) });
  return {
    ...s,
    cycle: d(t.cycle),
    shifts: t.shifts.map((x) => ({ ...span(x), capacity: x.capacity })),
    breaks: t.breaks.map(span),
    exceptions: t.exceptions.map(span),
  };
}

/** The same times in another unit. */
export function withUnit(t: ScheduleTable, unit: TimeUnit): ScheduleTable {
  const k = (v: number) => inUnit({ value: v, unit: t.unit }, unit);
  const span = <S extends { start: number; end: number }>(x: S): S => ({
    ...x,
    start: k(x.start),
    end: k(x.end),
  });
  return {
    unit,
    cycle: k(t.cycle),
    shifts: t.shifts.map(span),
    breaks: t.breaks.map(span),
    exceptions: t.exceptions.map(span),
  };
}

/** A day shift on a 24 h cycle, with an id and name no other schedule has. */
export function newSchedule(existing: readonly WorkSchedule[], name: (n: number) => string) {
  let n = existing.length + 1;
  while (existing.some((s) => s.id === `schedule_${n}`)) n++;
  const h = (value: number): Duration => ({ value, unit: "h" });
  return {
    id: `schedule_${n}`,
    name: name(n),
    cycle: h(24),
    shifts: [{ start: h(6), end: h(14), capacity: null }],
    breaks: [],
    exceptions: [],
  } satisfies WorkSchedule;
}

/** A piece of a row in the calendar view, as fractions of the row. */
export interface Band {
  from: number;
  to: number;
  kind: "shift" | "break";
  capacity: number | null;
}

const DAY_SECONDS = 86_400;

/**
 * The cycle as rows to draw: one per day when it is a whole number of days (2 to 14, so a
 * 168 h cycle is a week), else a single row. Breaks are drawn over the shifts they cut.
 */
export function calendarRows(s: WorkSchedule): Band[][] {
  const seconds = (d: Duration) => d.value * SECONDS_PER_UNIT[d.unit];
  const cycle = seconds(s.cycle);
  const days = cycle / DAY_SECONDS;
  const rowLength = Number.isInteger(days) && days >= 2 && days <= 14 ? DAY_SECONDS : cycle;
  const rows = Math.max(1, Math.round(cycle / rowLength));
  const spans = [
    ...s.shifts.map((x) => ({ x, kind: "shift" as const, capacity: x.capacity })),
    ...s.breaks.map((x) => ({ x, kind: "break" as const, capacity: null })),
  ];
  return Array.from({ length: rows }, (_, r) => {
    const r0 = r * rowLength;
    const r1 = r0 + rowLength;
    return spans.flatMap(({ x, kind, capacity }) => {
      const a = Math.max(seconds(x.start), r0);
      const b = Math.min(seconds(x.end), r1);
      return b > a
        ? [{ from: (a - r0) / rowLength, to: (b - r0) / rowLength, kind, capacity }]
        : [];
    });
  });
}
