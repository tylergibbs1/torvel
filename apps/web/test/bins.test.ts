import { describe, expect, it } from "vitest";
import { binsOf } from "../src/lib/bins.ts";

describe("histogram bins from the data", () => {
  it("counts every value exactly once, inside its own bin's edges", () => {
    const xs = [16.7, 16.9, 17.0, 17.3, 57.7, 17.1, 16.8];
    const b = binsOf(xs);
    if (!b) throw new Error("expected bins");
    expect(b.counts.reduce((s, c) => s + c, 0)).toBe(xs.length);
    expect(b.edges).toHaveLength(b.counts.length + 1);
    for (const x of xs) {
      const i = b.edges.findIndex(
        (e, j) => x >= e && x < (b.edges[j + 1] ?? Number.POSITIVE_INFINITY),
      );
      expect(i).toBeGreaterThanOrEqual(0);
    }
    expect(b.edges[0]).toBeLessThanOrEqual(16.7);
  });

  // The bug: bins hard-coded at 2 min from 0, whatever the data's spread and unit.
  it("sizes bins from the spread, not a fixed width from zero", () => {
    const tight = binsOf([100.1, 100.2, 100.25, 100.3, 100.4]);
    expect(tight?.edges[0]).toBeGreaterThan(99);
    const width = (tight?.edges[1] ?? 0) - (tight?.edges[0] ?? 0);
    expect(width).toBeLessThan(1);
  });

  it("never starts below the floor of a non-negative quantity", () => {
    expect(binsOf([0.1, 0.4, 2.2, 3.9], 0)?.edges[0]).toBeGreaterThanOrEqual(0);
  });

  it("gives one bin for identical values and nothing for no values", () => {
    expect(binsOf([5, 5, 5])?.counts).toEqual([3]);
    expect(binsOf([])).toBeNull();
  });
});
