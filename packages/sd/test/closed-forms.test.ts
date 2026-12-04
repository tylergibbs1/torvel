import { describe, expect, it } from "vitest";
import { bass, exponential, logistic, series, sir } from "./models.ts";

const last = (xs: readonly number[] | undefined) => xs?.at(-1) as number;
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe("exponential growth and decay", () => {
  // Hand calculation: Euler multiplies the stock by (1 + r·h) per step, so after n steps
  // S = 100·(1 + r·h)^n exactly (up to rounding). RK4 multiplies it by the degree-4 Taylor
  // polynomial of e^{r·h}: R(z) = 1 + z + z²/2 + z³/6 + z⁴/24.
  it.each([0.1, -0.1])("Euler and RK4 match their one-step amplification exactly (r = %s)", (r) => {
    const h = 0.25;
    const n = 40;
    const z = r * h;
    const euler = last(series(exponential(r, h, "euler")).series.S);
    expect(rel(euler, 100 * (1 + z) ** n)).toBeLessThan(1e-12);
    const R = 1 + z + z ** 2 / 2 + z ** 3 / 6 + z ** 4 / 24;
    const rk4 = last(series(exponential(r, h, "rk4")).series.S);
    expect(rel(rk4, 100 * R ** n)).toBeLessThan(1e-12);
    // Against the closed form 100·e^{rt}: RK4's error per step is about z⁵/120 relative,
    // 40 steps give ~3e-9; tolerance 1e-8. Euler's is O(h): ~1.2 % at t = 10.
    expect(rel(rk4, 100 * Math.exp(r * 10))).toBeLessThan(1e-8);
    expect(rel(euler, 100 * Math.exp(r * 10))).toBeLessThan(0.02);
  });

  it("converges at order 1 for Euler and order 4 for RK4 when the step halves", () => {
    const truth = 100 * Math.exp(-0.5 * 10);
    const err = (h: number, m: "euler" | "rk4") =>
      Math.abs(last(series(exponential(-0.5, h, m)).series.S) - truth);
    const eulerRatio = err(0.1, "euler") / err(0.05, "euler");
    const rk4Ratio = err(0.1, "rk4") / err(0.05, "rk4");
    expect(eulerRatio).toBeGreaterThan(1.9);
    expect(eulerRatio).toBeLessThan(2.1);
    expect(rk4Ratio).toBeGreaterThan(15);
    expect(rk4Ratio).toBeLessThan(17);
  });

  it("moves less than 0.1 % when the step halves (the step-size check agents run)", () => {
    const a = last(series(sir(0.125)).series.Recovered);
    const b = last(series(sir(0.0625)).series.Recovered);
    expect(rel(a, b)).toBeLessThan(0.001);
  });
});

describe("logistic growth", () => {
  it("follows K / (1 + (K − P0)/P0 · e^{−rt}) within 1e-6 relative (RK4, dt 0.125)", () => {
    const run = series(logistic(0.125));
    const P = run.series.Population as number[];
    run.times.forEach((t, i) => {
      const exact = 1000 / (1 + ((1000 - 10) / 10) * Math.exp(-0.3 * t));
      expect(rel(P[i] as number, exact)).toBeLessThan(1e-6);
    });
  });
});

describe("Bass diffusion", () => {
  it("follows m·(1 − e^{−(p+q)t}) / (1 + (q/p)·e^{−(p+q)t}) within 1e-6 of m (RK4, dt 1/16)", () => {
    const [p, q, m] = [0.03, 0.38, 10_000];
    const run = series(bass(1 / 16));
    run.times.forEach((t, i) => {
      const e = Math.exp(-(p + q) * t);
      const exact = (m * (1 - e)) / (1 + (q / p) * e);
      expect(Math.abs((run.series.Adopters?.[i] as number) - exact) / m).toBeLessThan(1e-6);
    });
  });
});

describe("SIR", () => {
  const run = series(sir(0.0625));
  const [N, beta, gamma, S0] = [1000, 0.3, 0.1, 990];
  const S = run.series.Susceptible as number[];
  const I = run.series.Infected as number[];
  const R = run.series.Recovered as number[];

  it("conserves the population to rounding at every step", () => {
    S.forEach((s, i) => {
      expect(Math.abs(s + (I[i] as number) + (R[i] as number) - N)).toBeLessThan(1e-9);
    });
  });

  it("ends at the final size S∞ = S0·exp(−(β/γ)(N − S∞)/N) within 1e-4 relative", () => {
    // dS/dR = −βS/(γN) gives S = S0·exp(−β R/(γN)); at the end I = 0, R∞ = N − S∞.
    let sInf = 1;
    for (let k = 0; k < 200; k++) sInf = S0 * Math.exp((-(beta / gamma) * (N - sInf)) / N);
    expect(rel(last(S), sInf)).toBeLessThan(1e-4);
  });

  it("peaks at I_max = I0 + S0 − (γN/β)(1 + ln(βS0/(γN))) within 1e-3 relative", () => {
    // At the peak S = γN/β; S + I − (γN/β)·ln S is conserved along trajectories.
    const sStar = (gamma * N) / beta;
    const iMax = 10 + S0 - sStar - sStar * Math.log(S0 / sStar);
    expect(rel(Math.max(...I), iMax)).toBeLessThan(1e-3);
  });
});
