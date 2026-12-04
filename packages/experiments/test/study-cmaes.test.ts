import { describe, expect, it } from "vitest";
import { createCmaEs, jacobiEigen } from "../src/study/cmaes.ts";
import { rngFor } from "../src/study/rng.ts";
import type { CoordinateKind } from "../src/study/types.ts";

const continuous = (d: number): CoordinateKind[] =>
  Array.from({ length: d }, () => ({ kind: "continuous" }));

/** Runs the search until `budget` evaluations; returns the best point and value seen. */
function minimise(
  kinds: readonly CoordinateKind[],
  f: (x: readonly number[]) => number,
  budget: number,
  seed = 1,
) {
  const es = createCmaEs({ kinds, rng: rngFor(seed, "cma") });
  let best = { x: [] as number[], f: Number.POSITIVE_INFINITY };
  let evals = 0;
  while (evals + es.populationSize <= budget) {
    const xs = es.ask();
    const fs = xs.map(f);
    evals += xs.length;
    fs.forEach((v, i) => {
      if (v < best.f) best = { x: xs[i] as number[], f: v };
    });
    es.tell(xs, fs);
  }
  return { best, es, evals };
}

describe("CMA-ES with margin", () => {
  it("diagonalises a symmetric matrix", () => {
    const S = [
      [4, 1, 0.5],
      [1, 3, 0.2],
      [0.5, 0.2, 2],
    ];
    const { values, vectors } = jacobiEigen(S);
    for (let k = 0; k < 3; k++) {
      const v = vectors.map((row) => row[k] as number);
      const Sv = S.map((row) => row.reduce((s, x, j) => s + x * (v[j] as number), 0));
      Sv.forEach((x, i) => {
        expect(x).toBeCloseTo((values[k] as number) * (v[i] as number), 10);
      });
    }
  });

  it("is deterministic for a seed", () => {
    const a = createCmaEs({ kinds: continuous(3), rng: rngFor(7, "cma") }).ask();
    const b = createCmaEs({ kinds: continuous(3), rng: rngFor(7, "cma") }).ask();
    expect(a).toEqual(b);
  });

  // Bar (set before running): sphere, d = 5, optimum 0.3 in every coordinate: f < 1e-8 within
  // 3000 evaluations.
  it("solves the sphere", () => {
    const { best } = minimise(
      continuous(5),
      (x) => x.reduce((s, v) => s + (v - 0.3) ** 2, 0),
      3000,
    );
    expect(best.f).toBeLessThan(1e-8);
  });

  // Bar: Rosenbrock, d = 4, on z = 4x − 2 (optimum z = 1, x = 0.75): f < 1e-6 and every
  // coordinate within 1e-3 of 0.75 within 20000 evaluations.
  it("solves a shifted Rosenbrock function", () => {
    const rosen = (x: readonly number[]) => {
      const z = x.map((v) => 4 * v - 2);
      let s = 0;
      for (let i = 0; i < z.length - 1; i++) {
        const a = z[i] as number;
        const b = z[i + 1] as number;
        s += 100 * (b - a * a) ** 2 + (1 - a) ** 2;
      }
      return s;
    };
    const { best } = minimise(continuous(4), rosen, 20000);
    expect(best.f).toBeLessThan(1e-6);
    for (const v of best.x) expect(Math.abs(v - 0.75)).toBeLessThan(1e-3);
  });

  // Bar: 2 continuous (optimum 0.37, 0.62) + 2 integers with 10 levels (optimum cells 3 and 7):
  // the best point hits both integers exactly, as cell centres, and the continuous coordinates
  // within 1e-3, within 3000 evaluations.
  it("solves a mixed-integer problem exactly in the integers", () => {
    const kinds: CoordinateKind[] = [
      { kind: "continuous" },
      { kind: "continuous" },
      { kind: "discrete", levels: 10 },
      { kind: "discrete", levels: 10 },
    ];
    const cell = (v: number) => Math.floor(v * 10);
    const f = (x: readonly number[]) =>
      ((x[0] as number) - 0.37) ** 2 +
      ((x[1] as number) - 0.62) ** 2 +
      (cell(x[2] as number) - 3) ** 2 +
      (cell(x[3] as number) - 7) ** 2;
    const { best } = minimise(kinds, f, 3000);
    expect(cell(best.x[2] as number)).toBe(3);
    expect(cell(best.x[3] as number)).toBe(7);
    expect(best.x[2]).toBeCloseTo(0.35, 12);
    expect(Math.abs((best.x[0] as number) - 0.37)).toBeLessThan(1e-3);
    expect(Math.abs((best.x[1] as number) - 0.62)).toBeLessThan(1e-3);
  });

  it("keeps every point in the unit cube", () => {
    const es = createCmaEs({ kinds: continuous(2), rng: rngFor(2, "cma"), sigma: 5 });
    for (const x of es.ask()) for (const v of x) expect(v >= 0 && v <= 1).toBe(true);
  });
});
