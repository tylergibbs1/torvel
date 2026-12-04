import { z } from "zod";

const SECOND = 1000;
const DAY = 86_400 * SECOND;
const YEAR = 365 * DAY;

/**
 * Model time units and their length in ticks (1 ms). A year is 365 days and a month
 * a twelfth of it (exactly 2,628,000,000 ms), so every unit is a whole number of ticks.
 */
export const TICKS_PER_UNIT = {
  second: SECOND,
  minute: 60 * SECOND,
  hour: 3600 * SECOND,
  day: DAY,
  week: 7 * DAY,
  month: YEAR / 12,
  quarter: YEAR / 4,
  year: YEAR,
} as const;

export const TimeUnitName = z.enum([
  "second",
  "minute",
  "hour",
  "day",
  "week",
  "month",
  "quarter",
  "year",
]);
export type TimeUnitName = z.infer<typeof TimeUnitName>;

const ALIASES: Readonly<Record<string, TimeUnitName>> = {
  s: "second",
  sec: "second",
  seconds: "second",
  min: "minute",
  minutes: "minute",
  hr: "hour",
  hours: "hour",
  days: "day",
  wk: "week",
  weeks: "week",
  mo: "month",
  months: "month",
  qtr: "quarter",
  quarters: "quarter",
  yr: "year",
  years: "year",
};

/** The unit a spelling names (`Days`, `yr`, `month`), or undefined. Case-insensitive. */
export function timeUnitOf(spelling: string): TimeUnitName | undefined {
  const key = spelling.trim().toLowerCase();
  const direct = TimeUnitName.safeParse(key);
  return direct.success ? direct.data : ALIASES[key];
}
