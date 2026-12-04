import { type Factor, type FactorDomain, gridLevels } from "@torvel/contracts";
import { permutation } from "./rng.ts";
import type { CoordinateKind, UnitPoint, UnitRng } from "./types.ts";

/** A value a patch can set: a number, or one of a categorical factor's values. */
export type FactorValue = number | Extract<FactorDomain, { kind: "categorical" }>["values"][number];

/** Cells a discrete domain splits the unit interval into; null for continuous. */
function cells(domain: FactorDomain): number | null {
  if (domain.kind === "continuous") return null;
  return domain.kind === "integer" ? domain.max - domain.min + 1 : domain.values.length;
}

export function coordinateKinds(factors: readonly Factor[]): CoordinateKind[] {
  return factors.map((f): CoordinateKind => {
    const levels = cells(f.domain);
    return levels === null ? { kind: "continuous" } : { kind: "discrete", levels };
  });
}

/** Index of the cell `u` falls in, of `n` equal cells of [0, 1]. */
const cellOf = (u: number, n: number) => Math.min(Math.max(Math.floor(u * n), 0), n - 1);

/** The factor value at unit coordinate `u`. */
function decodeValue(domain: FactorDomain, u: number): FactorValue {
  switch (domain.kind) {
    case "continuous":
      return domain.min + Math.min(Math.max(u, 0), 1) * (domain.max - domain.min);
    case "integer":
      return domain.min + cellOf(u, domain.max - domain.min + 1);
    case "categorical":
      return domain.values[cellOf(u, domain.values.length)] as FactorValue;
  }
}

/** Patch values of a unit point, keyed by factor id. */
export function decode(factors: readonly Factor[], point: UnitPoint): Record<string, FactorValue> {
  const out: Record<string, FactorValue> = {};
  factors.forEach((f, i) => {
    out[f.id] = decodeValue(f.domain, point[i] as number);
  });
  return out;
}

/** The unit coordinates a grid visits on one factor. */
function gridAxis(domain: FactorDomain, levels: number): number[] {
  const n = gridLevels(domain, levels);
  const total = cells(domain);
  if (total === null) return Array.from({ length: n }, (_, i) => i / (n - 1));
  // Spread n of the `total` cells evenly (first and last included); take each cell's centre.
  return Array.from({ length: n }, (_, i) => {
    const cell = n === 1 ? 0 : Math.round((i * (total - 1)) / (n - 1));
    return (cell + 0.5) / total;
  });
}

/** Full factorial, last factor varying fastest. */
export function gridDesign(factors: readonly Factor[], levels: number): UnitPoint[] {
  let points: number[][] = [[]];
  for (const f of factors) {
    const axis = gridAxis(f.domain, levels);
    points = points.flatMap((p) => axis.map((u) => [...p, u]));
  }
  return points;
}

/**
 * Latin hypercube (McKay, Beckman & Conover 1979): each dimension's [0, 1] is cut into n equal
 * strata, every stratum is used exactly once per dimension (a random permutation), and the point
 * falls uniformly within its stratum.
 */
export function lhsDesign(d: number, n: number, rng: UnitRng): UnitPoint[] {
  const points = Array.from({ length: n }, () => new Array<number>(d).fill(0));
  for (let j = 0; j < d; j++) {
    const order = permutation(rng, n);
    for (let i = 0; i < n; i++) {
      (points[i] as number[])[j] = ((order[i] as number) + rng.next()) / n;
    }
  }
  return points;
}

/**
 * Where a point puts each ordered factor, scaled to [0, 1] over the factor's range: the value the
 * model receives, not the design coordinate (they differ for integer factors).
 */
export function factorPositions(factors: readonly Factor[], point: UnitPoint): number[] {
  return factors.map((f, i) => {
    const value = decodeValue(f.domain, point[i] as number);
    if (f.domain.kind === "categorical" || typeof value !== "number") return point[i] as number;
    return (value - f.domain.min) / (f.domain.max - f.domain.min);
  });
}
