import { describe, expect, it } from "vitest";
import {
  FAMILY_ALPHA,
  holm,
  judgeFamily,
  objectiveVerdict,
  pairedDifference,
  pairedTTestP,
} from "../src/index.ts";

describe("holm", () => {
  // p.adjust(c(0.01, 0.04, 0.03, 0.005), "holm") in R: 0.03 0.06 0.06 0.02.
  it("matches R's p.adjust on the four-test textbook example", () => {
    const steps = holm([0.01, 0.04, 0.03, 0.005]);
    expect(steps.map((s) => s.adjustedP)).toEqual([
      expect.closeTo(0.03, 12),
      expect.closeTo(0.06, 12),
      expect.closeTo(0.06, 12),
      expect.closeTo(0.02, 12),
    ]);
    expect(steps.map((s) => s.significant)).toEqual([true, false, false, true]);
  });

  // Ten ordered p-values, Holm (1979) step-down by hand: (k - j + 1) p_(j), running maximum.
  it("steps down until the first acceptance, then accepts everything after it", () => {
    const p = [0.0002, 0.0015, 0.0021, 0.0034, 0.0042, 0.0078, 0.0111, 0.0322, 0.0483, 0.0611];
    const adjusted = [0.002, 0.0135, 0.0168, 0.0238, 0.0252, 0.039, 0.0444, 0.0966, 0.0966, 0.0966];
    const steps = holm(p);
    steps.forEach((s, i) => {
      expect(s.adjustedP).toBeCloseTo(adjusted[i] as number, 12);
    });
    expect(steps.filter((s) => s.significant)).toHaveLength(7);
    // The level each comparison is judged at: its own step while Holm rejects, then frozen
    // at the step where it stopped (divisor 3), so no later interval can clear zero.
    expect(steps.map((s) => s.divisor)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 3, 3]);
  });

  it("is the unadjusted test for a family of one", () => {
    expect(holm([0.03])).toEqual([{ adjustedP: 0.03, divisor: 1, significant: true }]);
    expect(holm([0.07])).toEqual([{ adjustedP: 0.07, divisor: 1, significant: false }]);
    expect(holm([])).toEqual([]);
  });

  it("caps adjusted p-values at 1 and keeps ties together", () => {
    const steps = holm([0.6, 0.6, 0.01]);
    expect(steps.map((s) => s.adjustedP)).toEqual([1, 1, 0.03]);
    expect(holm([0.02, 0.02]).map((s) => s.significant)).toEqual([true, true]);
  });
});

describe("pairedTTestP", () => {
  // Differences 2, 1, 3, 2, 2: mean 2, sd √½, t = √40, df 4. Closed form for df 4 with
  // θ = atan(t / 2): p = 1 − sin θ (1 + cos² θ / 2) = 1 − √(10/11) · 23/22 = 0.0031982.
  it("is the two-sided one-sample t p-value of the differences", () => {
    expect(pairedTTestP(5, 2, Math.SQRT1_2)).toBeCloseTo(1 - Math.sqrt(10 / 11) * (23 / 22), 9);
  });

  it("is 0 for a constant non-zero difference and 1 for an exact zero", () => {
    expect(pairedTTestP(4, 1.5, 0)).toBe(0);
    expect(pairedTTestP(4, 0, 0)).toBe(1);
  });
});

/** Seeded uniform PRNG (mulberry32), so the simulation is reproducible. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(u: () => number) {
  return () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
}

/** A family of k candidates that all equal the baseline in distribution (every null is true). */
function nullFamily(z: () => number, k: number, n: number) {
  // Common random numbers: each replication shares a seed effect across arms, as the engine does.
  const shared = Array.from({ length: n }, () => 10 + 2 * z());
  const arm = () => shared.map((s) => s + z());
  return {
    baseline: arm(),
    members: Array.from({ length: k }, (_, i) => ({ arm: `c${i}`, values: arm() })),
  };
}

describe("family-wise error under the null", () => {
  const FAMILIES = 4000;
  const K = 6;
  const N = 8;

  it("rejects at least one true null in at most α of families", () => {
    const z = normal(rng(20261203));
    let holmAny = 0;
    let rawAny = 0;
    for (let f = 0; f < FAMILIES; f++) {
      const { baseline, members } = nullFamily(z, K, N);
      const judged = judgeFamily(baseline, members);
      if ([...judged.values()].some((t) => t?.significant)) holmAny++;
      const raw = members.some((m) => {
        const d = pairedDifference("baseline", m.values, baseline).estimate;
        return d.kind === "interval" && (d.ci.lower > 0 || d.ci.upper < 0);
      });
      if (raw) rawAny++;
    }
    // Binomial standard error at α = 0.05 over 4000 families is 0.0034; allow three of them.
    expect(holmAny / FAMILIES).toBeLessThanOrEqual(FAMILY_ALPHA + 3 * 0.0034);
    // The unadjusted per-comparison rule this replaces does not hold the rate (about 1 − 0.95^6).
    expect(rawAny / FAMILIES).toBeGreaterThan(0.15);
  });

  it("gives an interval that clears zero exactly when Holm rejects", () => {
    const z = normal(rng(7));
    for (let f = 0; f < 300; f++) {
      const { baseline, members } = nullFamily(z, K, N);
      // Shift some arms so the family mixes rejections and acceptances.
      const shifted = members.map((m, i) => ({
        arm: m.arm,
        values: m.values.map((v) => v + (i % 3) * 0.6),
      }));
      for (const t of judgeFamily(baseline, shifted).values()) {
        if (t === null) continue;
        const clears = t.interval.lower > 0 || t.interval.upper < 0;
        expect(clears).toBe(t.significant);
        expect(t.family).toEqual({ method: "holm", alpha: FAMILY_ALPHA, size: K });
      }
    }
  });
});

describe("judgeFamily", () => {
  const base = [10, 11, 12, 13, 14];

  it("matches the unadjusted paired 95% interval when only one candidate is compared", () => {
    const values = [10.9, 12.3, 12.8, 14.2, 15.1];
    const [t] = judgeFamily(base, [{ arm: "a", values }]).values();
    const raw = pairedDifference("baseline", values, base).estimate;
    if (raw.kind !== "interval" || !t) throw new Error("expected an interval");
    expect(t.interval.level).toBe(0.95);
    expect(t.interval.lower).toBeCloseTo(raw.ci.lower, 12);
    expect(t.interval.upper).toBeCloseTo(raw.ci.upper, 12);
    expect(t.adjustedP).toBe(t.p);
    expect(t.family.size).toBe(1);
  });

  it("leaves out candidates with fewer than two pairs, so they do not widen the family", () => {
    const judged = judgeFamily(base, [
      { arm: "a", values: [11, 12, 13, 14, 15] },
      { arm: "b", values: [12, null, null, null, null] },
    ]);
    expect(judged.get("b")).toBeNull();
    expect(judged.get("a")?.family.size).toBe(1);
  });
});

describe("objectiveVerdict", () => {
  const base = [10, 11, 12, 13, 14];
  // Paired differences 0.6, 1.4, 0.2, 1.1, 0.7: t = 3.858, df 4, p = 0.0182. Clear of zero alone,
  // not once three other candidates share the family (Holm needs p ≤ 0.05 / 4).
  const lucky = [10.6, 12.4, 12.2, 14.1, 14.7];
  const flat = (shift: number) => base.map((v, i) => v + shift * (i % 2 ? 1 : -1));

  it("names the best candidate for a single comparison, carrying its family", () => {
    const v = objectiveVerdict("maximize", base, [{ arm: "a", values: lucky, comparable: true }]);
    if (v.kind !== "best") throw new Error(`expected best, got ${v.kind}`);
    expect(v.family).toEqual({ method: "holm", alpha: 0.05, size: 1 });
    expect(v.best.test.adjustedP).toBeCloseTo(0.01818, 5);
    expect(v.best.test.interval.level).toBe(0.95);
  });

  it("does not name a best that only the unadjusted interval supports", () => {
    const v = objectiveVerdict("maximize", base, [
      { arm: "a", values: lucky, comparable: true },
      { arm: "b", values: flat(0.5), comparable: true },
      { arm: "c", values: flat(0.4), comparable: true },
      { arm: "d", values: flat(0.3), comparable: true },
    ]);
    expect(v).toEqual({
      kind: "no-difference",
      reason: "within-noise",
      compared: ["a", "b", "c", "d"],
      family: { method: "holm", alpha: 0.05, size: 4 },
    });
  });

  it("counts an infeasible candidate in the family but never names it", () => {
    const jitter = base.map((v, i) => v + 5 + (i % 2 ? 0.1 : -0.1));
    const v = objectiveVerdict("maximize", base, [
      { arm: "a", values: jitter, comparable: false },
      { arm: "b", values: base, comparable: true },
    ]);
    expect(v).toEqual({
      kind: "no-difference",
      reason: "unchanged",
      compared: ["b"],
      family: { method: "holm", alpha: 0.05, size: 2 },
    });
  });
});
