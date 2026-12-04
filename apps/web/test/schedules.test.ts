import { describe, expect, it } from "vitest";
import {
  calendarRows,
  newSchedule,
  scheduleTable,
  tableSchedule,
  withUnit,
} from "../src/data/schedules.ts";
import type { WorkSchedule } from "../src/data/types.ts";

const h = (value: number) => ({ value, unit: "h" as const });
const week: WorkSchedule = {
  id: "week",
  name: "Week",
  cycle: h(168),
  shifts: [{ start: h(6), end: h(14), capacity: 2 }],
  breaks: [{ start: { value: 600, unit: "min" }, end: h(10.5) }],
  exceptions: [],
};

describe("schedule tables", () => {
  it("show every time in the cycle's unit and write them back in it", () => {
    const table = scheduleTable(week);
    expect(table.breaks).toEqual([{ start: 10, end: 10.5 }]);
    expect(tableSchedule(table, week).breaks).toEqual([{ start: h(10), end: h(10.5) }]);
  });

  it("keep durations when the unit changes", () => {
    expect(withUnit(scheduleTable(week), "min").shifts).toEqual([
      { start: 360, end: 840, capacity: 2 },
    ]);
  });

  it("draw a 168 h cycle as seven day rows, the break over its shift", () => {
    const rows = calendarRows(week);
    expect(rows).toHaveLength(7);
    expect(rows[0]).toEqual([
      { from: 0.25, to: 14 / 24, kind: "shift", capacity: 2 },
      { from: 10 / 24, to: 10.5 / 24, kind: "break", capacity: null },
    ]);
    expect(rows[1]).toEqual([]);
  });

  it("number a new schedule past the ones that exist", () => {
    const made = newSchedule([{ ...week, id: "schedule_2" }], (n) => `Schedule ${n}`);
    expect(made.id).toBe("schedule_3");
  });
});
