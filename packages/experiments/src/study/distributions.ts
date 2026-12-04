import { DetMath, type Factor } from "@torvel/contracts";
import { normalQuantile } from "@torvel/engine";
import type { UnitPoint, UnitPrior, UnitRng } from "./types.ts";

/**
 * Each factor's input distribution mapped onto its unit coordinate. A continuous factor's value
 * is x = min + u (max − min); an integer factor's proxy is x = min − ½ + u (max − min + 1), so
 * the cell decoding to integer k is [k − ½, k + ½). The distribution's numbers are in the
 * factor's unit and it is truncated to that range. Categorical factors are uniform.
 */
interface Axis {
  /** Unit coordinate of a uniform draw. */
  sample(p: number): number;
  /** Density of the unit coordinate. */
  density(u: number): number;
}

const UNIFORM: Axis = { sample: (p) => p, density: (u) => (u >= 0 && u <= 1 ? 1 : 0) };

/** Range [a, b] of a factor's value proxy, or null for categorical. */
function range(f: Factor): readonly [number, number] | null {
  const d = f.domain;
  if (d.kind === "continuous") return [d.min, d.max];
  if (d.kind === "integer") return [d.min - 0.5, d.max + 0.5];
  return null;
}

function triangular(a: number, b: number, mode: number): Axis {
  const c = Math.min(Math.max(mode, a), b);
  const w = b - a;
  const fc = (c - a) / w;
  return {
    sample(p) {
      const x = p < fc ? a + Math.sqrt(p * w * (c - a)) : b - Math.sqrt((1 - p) * w * (b - c));
      return (x - a) / w;
    },
    density(u) {
      if (u < 0 || u > 1) return 0;
      const x = a + u * w;
      // Density of x, times w for the change of variable to u.
      const fx =
        x < c ? (2 * (x - a)) / (w * (c - a)) : x > c ? (2 * (b - x)) / (w * (b - c)) : 2 / w;
      return fx * w;
    },
  };
}

/**
 * Complementary error function, Chebyshev fit with fractional error below 1.2e-7 everywhere
 * (Press, Teukolsky, Vetterling & Flannery, Numerical Recipes, 3rd ed., §6.2, `erfcc`), on
 * DetMath.exp so it is bit-identical across runtimes.
 */
function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const poly =
    -z * z -
    1.26551223 +
    t *
      (1.00002368 +
        t *
          (0.37409196 +
            t *
              (0.09678418 +
                t *
                  (-0.18628806 +
                    t *
                      (0.27886807 +
                        t *
                          (-1.13520398 +
                            t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))));
  const r = t * DetMath.exp(poly);
  return x >= 0 ? r : 2 - r;
}

/** Standard normal CDF. */
export function normalCdf(z: number): number {
  return 0.5 * erfc(-z / Math.SQRT2);
}

const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);

function truncatedNormal(a: number, b: number, mean: number, sd: number): Axis {
  const pa = normalCdf((a - mean) / sd);
  const pb = normalCdf((b - mean) / sd);
  const mass = pb - pa;
  // The range lies so far in a tail that the normal puts no mass on it: fall back to uniform.
  if (!(mass > 1e-12)) return UNIFORM;
  const w = b - a;
  return {
    sample(p) {
      const x = mean + sd * normalQuantile(pa + p * mass);
      return Math.min(Math.max((x - a) / w, 0), 1);
    },
    density(u) {
      if (u < 0 || u > 1) return 0;
      const z = (a + u * w - mean) / sd;
      return ((INV_SQRT_2PI * DetMath.exp(-0.5 * z * z)) / (sd * mass)) * w;
    },
  };
}

function axis(f: Factor): Axis {
  const r = range(f);
  if (r === null) return UNIFORM;
  const [a, b] = r;
  switch (f.distribution.kind) {
    case "uniform":
      return UNIFORM;
    case "triangular":
      return triangular(a, b, f.distribution.mode);
    case "normal":
      return truncatedNormal(a, b, f.distribution.mean, f.distribution.sd);
  }
}

/** The product of the factors' distributions over the unit cube (independent factors). */
export function factorPrior(factors: readonly Factor[]): UnitPrior {
  const axes = factors.map(axis);
  return {
    sample: (rng: UnitRng) => axes.map((a) => a.sample(rng.next())),
    density: (point: UnitPoint) => axes.reduce((p, a, i) => p * a.density(point[i] as number), 1),
  };
}

/** `n` independent draws of the factors (the outer samples of a Monte Carlo study). */
export function monteCarloDesign(factors: readonly Factor[], n: number, rng: UnitRng): UnitPoint[] {
  const prior = factorPrior(factors);
  return Array.from({ length: n }, () => prior.sample(rng));
}
