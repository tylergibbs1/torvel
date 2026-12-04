import type { KpiUnit } from "../data/types.ts";
import { fmt, fmtSigned } from "./format.ts";

/** A KPI unit, or percentage points for a difference between two percentages. */
export type QuantityUnit = KpiUnit | "pp";

/** The unit a difference of `unit` values is in: a change in a percentage is in points. */
export const deltaUnit = (unit: KpiUnit): QuantityUnit => (unit === "%" ? "pp" : unit);

/** A percentage sits on its number; every other unit follows a thin space ("6.3 /h"). */
const withUnit = (digits: string, unit: QuantityUnit) =>
  unit === "%" ? `${digits}%` : `${digits} ${unit}`;

/** A KPI value with its unit. The only way results and experiments print a KPI number. */
export const quantity = (value: number, unit: QuantityUnit, decimals: number): string =>
  withUnit(fmt(value, decimals), unit);

/** A signed difference with its unit; a value that rounds to zero carries no sign. */
export const signedQuantity = (value: number, unit: QuantityUnit, decimals: number): string =>
  withUnit(fmtSigned(value, decimals), unit);

/**
 * Decimals that show the first significant digit of a 95% half-width, never fewer than the KPI's
 * own: an interval that exists must not print as "± 0.0" (and its mean as a bare "0.0").
 */
export function intervalDecimals(half: number | null, decimals: number): number {
  // Below a millionth a half-width is rounding error in the paired differences, not spread.
  if (half === null || !Number.isFinite(half) || half < 5e-7) return decimals;
  return Math.min(6, Math.max(decimals, Math.floor(-Math.log10(half)) + 1));
}

/** A difference with its 95% half-width, the unit said once: "−3.4 ± 0.6 pp". */
export function signedInterval(
  value: number,
  half: number | null,
  unit: QuantityUnit,
  decimals: number,
): string {
  const d = intervalDecimals(half, decimals);
  return withUnit(`${fmtSigned(value, d)} ± ${fmt(half, d)}`, unit);
}
