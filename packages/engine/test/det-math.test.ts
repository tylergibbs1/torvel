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
  it("atan2 over a square round the origin", () => {
    const ys = [...inputs(N, (u) => 200 * u - 100)];
    const xs = [...inputs(N, (u) => 300 * u - 150)].reverse();
    expect(bitsHash(ys.map((y, i) => DetMath.atan2(y, xs[i] as number)))).toBe(GOLDEN.atan2);
  });
  it("sine and cosine of degrees over (-720, 720)", () => {
    const ds = [...inputs(N, (u) => 1440 * u - 720)];
    expect(bitsHash([...ds.map(DetMath.sinDeg), ...ds.map(DetMath.cosDeg)])).toBe(GOLDEN.sinCos);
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
  it("keeps atan2 within one ulp, and degrees within 2e-16 of the runtime's Math", () => {
    let worst = 0;
    const ys = [...inputs(N, (u) => 10 ** (12 * u - 6) * (u < 0.5 ? -1 : 1))];
    const xs = [...inputs(N, (u) => 300 * u - 150)].reverse();
    ys.forEach((y, i) => {
      const x = xs[i] as number;
      worst = Math.max(worst, ulps(DetMath.atan2(y, x), Math.atan2(y, x)));
    });
    expect(worst).toBeLessThanOrEqual(1);
    // Within an eighth of a turn both convert degrees the same way; beyond it sinDeg reduces
    // exactly while Math rounds the large radian argument, so check sin² + cos² instead.
    let off = 0;
    for (const d of inputs(N, (u) => 90 * u - 45)) {
      const r = d * (Math.PI / 180);
      off = Math.max(off, Math.abs(DetMath.sinDeg(d) - Math.sin(r)));
      off = Math.max(off, Math.abs(DetMath.cosDeg(d) - Math.cos(r)));
    }
    expect(off).toBeLessThanOrEqual(2 * Number.EPSILON);
    let unit = 0;
    for (const d of inputs(N, (u) => 1440 * u - 720))
      unit = Math.max(unit, Math.abs(DetMath.sinDeg(d) ** 2 + DetMath.cosDeg(d) ** 2 - 1));
    expect(unit).toBeLessThanOrEqual(2 * Number.EPSILON);
  });
  it("gives whole quarter turns exactly, and the usual angles", () => {
    for (const [d, sin, cos] of [
      [0, 0, 1],
      [90, 1, 0],
      [180, 0, -1],
      [270, -1, 0],
      [-90, -1, 0],
      [450, 1, 0],
    ] as const) {
      expect(Math.abs(DetMath.sinDeg(d))).toBe(Math.abs(sin));
      expect(DetMath.sinDeg(d) === sin || sin === 0).toBe(true);
      expect(DetMath.cosDeg(d) === cos || cos === 0).toBe(true);
      expect(Math.abs(DetMath.cosDeg(d))).toBe(Math.abs(cos));
    }
    expect(DetMath.sinDeg(30)).toBeCloseTo(0.5, 15);
    expect(DetMath.cosDeg(45)).toBeCloseTo(Math.SQRT1_2, 15);
    expect(DetMath.atan2Deg(1, 1)).toBeCloseTo(45, 13);
    expect(DetMath.atan2Deg(0, -1)).toBe(180);
    expect(DetMath.atan2Deg(-1, 0)).toBe(-90);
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

const GOLDEN = {
  log: "d3acfa74",
  log1p: "73571fef",
  exp: "b99451f9",
  atan2: "aea1256",
  sinCos: "ccfd11f0",
};
