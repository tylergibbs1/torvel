import { z } from "zod";
import { exp, log } from "./det-math.ts";

/**
 * Relative-accuracy quantile sketch of non-negative observations (DDSketch: Masson, Rim and Lee
 * 2019, PVLDB 12(12), doi 10.14778/3352063.3352135). A positive value x falls in bin
 * i = ceil(log_γ x) with γ = (1 + α)/(1 − α); the bin reports 2γ^i/(γ + 1), which is within a
 * relative error α of every value in it. So any quantile read from the sketch is within α of the
 * exact sample quantile of the same rank. Zeros are counted apart; count, sum, min and max are exact.
 * The engine records into it and analysis merges and reads it with the same mapping, from here.
 */
export const SKETCH_RELATIVE_ACCURACY = 0.01;
const GAMMA = (1 + SKETCH_RELATIVE_ACCURACY) / (1 - SKETCH_RELATIVE_ACCURACY);
const LOG_GAMMA = log(GAMMA);

/** Bin of a positive value. */
export function sketchIndex(x: number): number {
  return Math.ceil(log(x) / LOG_GAMMA);
}

/** The value a bin reports: within the relative accuracy of every value in the bin. */
export function sketchValue(index: number): number {
  return (2 * exp(index * LOG_GAMMA)) / (GAMMA + 1);
}

const finite = z.number().finite();

export const Sketch = z
  .object({
    relativeAccuracy: z.literal(SKETCH_RELATIVE_ACCURACY),
    count: z.number().int().positive(),
    sum: finite,
    min: finite.nonnegative(),
    max: finite.nonnegative(),
    zeroCount: z.number().int().nonnegative(),
    /** Bin indexes, ascending; `counts[i]` observations fell in bin `indexes[i]`. */
    indexes: z.array(z.number().int()),
    counts: z.array(z.number().int().positive()),
  })
  .strict()
  .refine((s) => s.indexes.length === s.counts.length, "indexes and counts must align");
export type Sketch = z.infer<typeof Sketch>;
