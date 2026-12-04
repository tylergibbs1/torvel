import { LABEL_FONT } from "./labels.ts";

/** Steps the rulers count in, metres; 5 m at the usual zoom, coarser as the plan zooms out. */
const STEPS = [5, 10, 20, 50, 100, 200, 500, 1000] as const;

/**
 * Ruler marks along `extent` metres at `pxPerMetre`: the finest step whose labels (as wide as
 * the longest number, in the ruler's mono font) keep clear of each other.
 */
export function rulerTicks(extent: number, pxPerMetre: number): number[] {
  const label = String(Math.floor(extent)).length * LABEL_FONT * 0.62 + 8;
  const step: number = STEPS.find((s) => s * pxPerMetre >= label) ?? 1000;
  return Array.from({ length: Math.floor(extent / step) + 1 }, (_, i) => i * step);
}
