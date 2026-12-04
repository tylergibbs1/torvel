import { z } from "zod";

const nonNegative = z.number().finite().nonnegative();
const positive = z.number().finite().positive();

export const TimeUnit = z.enum(["ms", "s", "min", "h"]);
export type TimeUnit = z.infer<typeof TimeUnit>;

/** Milliseconds per unit. One engine tick is one millisecond. */
export const MS_PER_TIME_UNIT: Readonly<Record<TimeUnit, number>> = {
  ms: 1,
  s: 1_000,
  min: 60_000,
  h: 3_600_000,
};

export const Duration = z.object({ value: nonNegative, unit: TimeUnit }).strict();
export type Duration = z.infer<typeof Duration>;

export const PositiveDuration = z.object({ value: positive, unit: TimeUnit }).strict();
export type PositiveDuration = z.infer<typeof PositiveDuration>;

export const LengthUnit = z.enum(["mm", "m"]);
export type LengthUnit = z.infer<typeof LengthUnit>;
export const METRES_PER_LENGTH_UNIT: Readonly<Record<LengthUnit, number>> = { mm: 0.001, m: 1 };

export const Length = z.object({ value: positive, unit: LengthUnit }).strict();
export type Length = z.infer<typeof Length>;

export const SpeedUnit = z.enum(["m/s", "m/min"]);
export type SpeedUnit = z.infer<typeof SpeedUnit>;
export const METRES_PER_SECOND_PER_SPEED_UNIT: Readonly<Record<SpeedUnit, number>> = {
  "m/s": 1,
  "m/min": 1 / 60,
};

export const Speed = z.object({ value: positive, unit: SpeedUnit }).strict();
export type Speed = z.infer<typeof Speed>;

export const AngularSpeedUnit = z.enum(["deg/s", "rpm"]);
export type AngularSpeedUnit = z.infer<typeof AngularSpeedUnit>;
export const DEGREES_PER_SECOND_PER_ANGULAR_SPEED_UNIT: Readonly<Record<AngularSpeedUnit, number>> =
  { "deg/s": 1, rpm: 6 };

export const AngularSpeed = z.object({ value: positive, unit: AngularSpeedUnit }).strict();
export type AngularSpeed = z.infer<typeof AngularSpeed>;
