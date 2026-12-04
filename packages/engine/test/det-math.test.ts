import { describe, expect, it } from "vitest";
import { DetMath, Pcg32 } from "../src/index.ts";

/** FNV-1a over the IEEE-754 bits of every result. */
function bitsHash(values: Iterable<number>): string {
  const f = new Float64Array(1);
  const w = new Uint32Array(f.buffer);
  let h = 0x811c9dc5;
  for (const v of values) {
    f[0] = v;
    h = Math.imul(h ^ (w[0] as number), 16777619);
    h = Math.imul(h ^ (w[1] as number), 16777619);
  }
  return (h >>> 0).toString(16);
}

function* inputs(n: number, scale: (u: number) => number): Generator<number> {
  const rng = new Pcg32(1, 2, 3, 4);
  for (let i = 0; i < n; i++) yield scale(rng.nextOpen01());
}

const N = 200_000;
const ulps = (a: number, b: number) => Math.abs(a - b) / (Number.EPSILON * Math.abs(b));

// These goldens are the same bits on Node (V8) and Bun (JavaScriptCore). CI runs
// this file under both; a mismatch means a seed no longer reproduces everywhere.
describe("DetMath is bit-identical on every runtime", () => {
  it("log over the sampler's open unit interval", () => {
    expect(bitsHash([...inputs(N, (u) => u)].map(DetMath.log))).toBe(GOLDEN.log);
  });
  it("log1p over (-1, 1)", () => {
    expect(bitsHash([...inputs(N, (u) => 2 * u - 1)].map(DetMath.log1p))).toBe(GOLDEN.log1p);
  });
  it("exp over (-700, 700)", () => {
    expect(bitsHash([...inputs(N, (u) => 1400 * u - 700)].map(DetMath.exp))).toBe(GOLDEN.exp);
  });
});

describe("DetMath accuracy", () => {
  it("stays within one ulp of the runtime's Math", () => {
    let worst = 0;
    for (const x of inputs(N, (u) => 10 ** (40 * u - 20))) {
      worst = Math.max(worst, ulps(DetMath.log(x), Math.log(x)));
      worst = Math.max(worst, ulps(DetMath.log1p(x), Math.log1p(x)));
    }
    for (const x of inputs(N, (u) => 1400 * u - 700))
      worst = Math.max(worst, ulps(DetMath.exp(x), Math.exp(x)));
    expect(worst).toBeLessThanOrEqual(1);
  });
  it("handles the special values", () => {
    expect(DetMath.log(0)).toBe(Number.NEGATIVE_INFINITY);
    expect(DetMath.log(-1)).toBeNaN();
    expect(DetMath.log(1)).toBe(0);
    expect(DetMath.log(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(DetMath.log(5e-324)).toBe(Math.log(5e-324));
    expect(DetMath.log1p(-1)).toBe(Number.NEGATIVE_INFINITY);
    expect(DetMath.log1p(-2)).toBeNaN();
    expect(DetMath.log1p(1e-300)).toBe(1e-300);
    expect(DetMath.exp(0)).toBe(1);
    expect(DetMath.exp(710)).toBe(Number.POSITIVE_INFINITY);
    expect(DetMath.exp(-746)).toBe(0);
    expect(DetMath.exp(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(DetMath.exp(Number.NaN)).toBeNaN();
  });
});

const GOLDEN = { log: "d3acfa74", log1p: "73571fef", exp: "b99451f9" };
