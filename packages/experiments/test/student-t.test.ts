import { describe, expect, it } from "vitest";
import { studentTQuantile } from "../src/index.ts";

// Reference values: R `qt(p, df)`; df 49 and 1000 checked by Simpson integration of the t density.
const TABLE: [p: number, df: number, t: number][] = [
  [0.975, 1, 12.706204736174698],
  [0.975, 2, 4.302652729749464],
  [0.975, 3, 3.182446305284263],
  [0.975, 4, 2.776445105197799],
  [0.975, 5, 2.570581835636314],
  [0.975, 7, 2.364624251592785],
  [0.975, 9, 2.262157162798205],
  [0.975, 10, 2.228138851986274],
  [0.975, 30, 2.042272456301238],
  [0.975, 49, 2.009575237129235],
  [0.975, 100, 1.983971518523552],
  [0.975, 1000, 1.962339080826645],
  [0.995, 4, 4.604094871415897],
  [0.9, 20, 1.325340706985046],
  [0.95, 15, 1.75305035569255],
  [0.025, 10, -2.228138851986274],
];

describe("studentTQuantile", () => {
  it.each(TABLE)("qt(%d, %d) = %d", (p, df, t) => {
    expect(studentTQuantile(p, df)).toBeCloseTo(t, 9);
  });

  it("approaches the normal quantile for large df", () => {
    expect(studentTQuantile(0.975, 9999)).toBeCloseTo(1.960201, 5);
  });

  it("is zero at the median and rejects invalid arguments", () => {
    expect(studentTQuantile(0.5, 3)).toBe(0);
    expect(() => studentTQuantile(1, 3)).toThrow(RangeError);
    expect(() => studentTQuantile(0.9, 0)).toThrow(RangeError);
  });
});
