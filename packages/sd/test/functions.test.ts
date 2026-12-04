import { describe, expect, it } from "vitest";
import { parseExpr, printExpr } from "../src/index.ts";
import { series } from "./models.ts";

const T = 6;

/** A unit step into a delay or smooth at t = 1, from equilibrium at 0. */
function stepThrough(fn: string) {
  return series(
    {
      time: { start: 0, stop: 30, dt: 1 / 64, units: "week" },
      method: "rk4",
      stocks: [],
      auxes: [
        { name: "input", equation: "STEP(10, 1)", units: "orders/week" },
        { name: "output", equation: fn, units: "orders/week" },
      ],
      parameters: [{ name: "delay_time", value: T, units: "week" }],
    },
    { outputs: ["output"] },
  );
}

const close = (
  got: readonly number[] | undefined,
  times: readonly number[],
  f: (t: number) => number,
) => {
  times.forEach((t, i) => {
    expect(Math.abs((got?.[i] as number) - f(t))).toBeLessThan(1e-6);
  });
};

describe("delays and smooths (Sterman 2000, ch. 11)", () => {
  // A step of height u through an order-n exponential delay of mean D answers with the
  // Erlang(n, D/n) CDF: u·(1 − e^{−x}·Σ_{k<n} x^k/k!), x = n·(t − 1)/D.
  const erlang = (n: number) => (t: number) => {
    if (t < 1) return 0;
    const x = (n * (t - 1)) / T;
    let sum = 0;
    let term = 1;
    for (let k = 0; k < n; k++) {
      sum += term;
      term *= x / (k + 1);
    }
    return 10 * (1 - Math.exp(-x) * sum);
  };

  it.each([
    ["DELAY1(input, delay_time)", 1],
    ["DELAY3(input, delay_time)", 3],
    ["DELAYN(input, delay_time, 5)", 5],
    ["SMTH1(input, delay_time)", 1],
    ["SMTH3(input, delay_time)", 3],
    ["SMTHN(input, delay_time, 2)", 2],
  ])("%s answers a step with the Erlang CDF of order %i", (fn, n) => {
    const run = stepThrough(fn);
    close(run.series.output, run.times, erlang(n));
  });

  it("starts in equilibrium with an explicit initial value", () => {
    const run = stepThrough("DELAY3(input, delay_time, 4)");
    expect(run.series.output?.[0]).toBe(4);
  });
});

describe("lookups", () => {
  const table = (extrapolate: boolean) =>
    series(
      {
        time: { start: 0, stop: 4, dt: 1, units: "day" },
        stocks: [],
        auxes: [
          {
            name: "effect",
            equation: "TIME - 1",
            lookup: {
              points: [
                [0, 0],
                [1, 2],
                [2, 3],
              ],
              extrapolate,
            },
          },
          { name: "named", equation: "ramp_table(TIME / 2)" },
        ],
        lookups: [
          {
            name: "ramp_table",
            points: [
              [0, 10],
              [1, 20],
            ],
          },
        ],
      },
      { outputs: ["effect", "named"] },
    );

  it("interpolates linearly and clamps at the ends", () => {
    // x = t − 1 for t = 0..4 → −1, 0, 1, 2, 3 → clamp 0, 0, 2, 3, clamp 3.
    expect(table(false).series.effect).toEqual([0, 0, 2, 3, 3]);
    // ramp_table(t/2) = 10 + 10·min(t/2, 1).
    expect(table(false).series.named).toEqual([10, 15, 20, 20, 20]);
  });

  it("extends the end segments when asked", () => {
    // Below 0 the first segment (slope 2) gives −2; above 2 the last (slope 1) gives 4.
    expect(table(true).series.effect).toEqual([-2, 0, 2, 3, 4]);
  });
});

describe("test inputs and operators", () => {
  const run = series(
    {
      time: { start: 0, stop: 4, dt: 0.5, units: "day" },
      stocks: [],
      auxes: [
        { name: "step_in", equation: "STEP(5, 2)" },
        { name: "ramp_in", equation: "RAMP(2, 1, 3)" },
        { name: "pulse_in", equation: "PULSE(3, 1, 2)" },
        { name: "logic", equation: "IF TIME >= 1 AND NOT (TIME = 3) THEN 7 MOD 3 ELSE -2 ^ 2" },
        { name: "math", equation: "MAX(ABS(-3), SQRT(4)) + INT(2.7) + LN(EXP(1)) + LOG10(100)" },
      ],
    },
    { outputs: ["step_in", "ramp_in", "pulse_in", "logic", "math"] },
  );

  it("evaluates STEP, RAMP and PULSE by hand", () => {
    expect(run.series.step_in).toEqual([0, 0, 0, 0, 5, 5, 5, 5, 5]);
    expect(run.series.ramp_in).toEqual([0, 0, 0, 1, 2, 3, 4, 4, 4]);
    // Magnitude/DT = 6 during the step that starts at 1 and at 3.
    expect(run.series.pulse_in).toEqual([0, 0, 6, 0, 0, 0, 6, 0, 0]);
  });

  it("follows XMILE precedence: ^ before unary minus, MOD floored", () => {
    // −2^2 = −4; 7 MOD 3 = 1.
    expect(run.series.logic).toEqual([-4, -4, 1, 1, 1, 1, -4, 1, 1]);
    expect(run.series.math?.[0]).toBeCloseTo(3 + 2 + 1 + 2, 12);
  });

  it("prints what it parses", () => {
    for (const src of [
      "a + b * c ^ -d",
      'IF x <> 1 OR NOT y THEN "birth rate" ELSE DELAY3(z, 2)',
      "{a comment} -(a - b) MOD 3 / 2.5e-3",
    ]) {
      const ast = parseExpr(src);
      expect(parseExpr(printExpr(ast))).toEqual(ast);
    }
  });

  it("reads the spellings of Torvel's expression language too: != and %", () => {
    expect(parseExpr("if a != 1 then b % 3 else 0")).toEqual(
      parseExpr("IF a <> 1 THEN b MOD 3 ELSE 0"),
    );
  });
});
