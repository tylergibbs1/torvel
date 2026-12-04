import { describe, expect, it } from "vitest";
import { share } from "../src/fluid/share.ts";

// The sharing rule on its own (docs/simulation-semantics.md, "Fluid and bulk", Rates): weighted
// max-min fairness by progressive filling, priority classes first.

const claim = (bound: number, weight = bound, priority = 0) => ({ bound, weight, priority });

describe("share", () => {
  it("gives every claim the same fraction of its weight", () => {
    // 6 over weights 4 and 8: λ = 6 / 12, so 2 and 4.
    expect(share(6, [claim(4), claim(8)])).toEqual([2, 4]);
  });

  it("caps a claim at its bound and gives the rest to the others", () => {
    // Weights 4, 4 and 8, the first bounded at 1: it saturates at 1, the 5 left go 4 : 8.
    const out = share(6, [claim(1, 4), claim(4), claim(8)]);
    expect(out[0]).toBe(1);
    expect(out[1]).toBeCloseTo(5 / 3, 12);
    expect(out[2]).toBeCloseTo(10 / 3, 12);
  });

  it("serves a higher priority first", () => {
    expect(share(6, [claim(8, 8, 0), claim(4, 4, 1)])).toEqual([2, 4]);
  });

  it("gives every bound when the amount is unlimited or enough", () => {
    expect(share(Number.POSITIVE_INFINITY, [claim(3), claim(5)])).toEqual([3, 5]);
    expect(share(10, [claim(3), claim(5)])).toEqual([3, 5]);
  });

  it("never gives more than the amount", () => {
    const amounts = [0, 0.1, 1, 7.3, 11];
    for (const a of amounts) {
      const out = share(a, [claim(2, 1), claim(3, 5, 2), claim(9, 2), claim(0.5, 1, 2)]);
      const total = out.reduce((s, x) => s + x, 0);
      expect(total).toBeLessThanOrEqual(a * (1 + 1e-15));
    }
  });
});
