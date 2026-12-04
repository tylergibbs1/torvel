/**
 * Shared shapes of the study algorithms. Every algorithm works in the unit cube: a point is one
 * number in [0, 1] per factor, in factor order, and `decode` (design.ts) turns it into the patch
 * values the model receives. Algorithms are pure functions of their inputs and a `UnitRng`, so
 * a study is reproducible from its design seed.
 */

/** Uniform draws in the open interval (0, 1); backed by a PCG32 substream. */
export interface UnitRng {
  next(): number;
}

/** A point in the unit cube, one coordinate per factor. */
export type UnitPoint = readonly number[];

/** How an optimizer or sampler must treat each coordinate. */
export type CoordinateKind =
  /** Any value in [0, 1]. */
  | { readonly kind: "continuous" }
  /** `levels` equally likely cells of [0, 1]; integer and categorical factors. */
  | { readonly kind: "discrete"; readonly levels: number };

/** A prior (or input distribution) over the unit cube. */
export interface UnitPrior {
  sample(rng: UnitRng): number[];
  /** Density up to a constant; 0 outside the support. */
  density(point: UnitPoint): number;
}

/** Direction of an objective: the algorithms minimise `sign * value`. */
export type Direction = "minimize" | "maximize";
