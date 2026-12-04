import { describe, expect, it } from "vitest";
import type { ScenarioResult } from "../src/data/types.ts";
import { warmupCheck } from "../src/workspace/results/warmup.ts";

/** A baseline whose WIP per hourly bucket follows `wip`. */
function scenario(wip: (h: number) => number, buckets = 48): ScenarioResult {
  return {
    wipSeries: Array.from({ length: buckets }, (_, i) => {
      const mean = wip(i);
      return { t: i + 0.5, mean, lo: mean - 0.1, hi: mean + 0.1 };
    }),
  } as unknown as ScenarioResult;
}

/** Seeded noise in [−0.25, 0.25): a small multiplicative congruential generator, fixed per hour. */
const NOISE = Array.from({ length: 64 }, (_, i) => {
  let x = 12345 + i * 2654435761;
  for (let k = 0; k < 3; k++) x = (x * 48271) % 2147483647;
  return (x / 2147483647 - 0.5) / 2;
});
const wiggle = (h: number) => NOISE[h] as number;

describe("warm-up check on the baseline's WIP", () => {
  it("calls a flat series settled", () => {
    expect(warmupCheck(scenario((h) => 5 + wiggle(h)))).toEqual({ kind: "settled" });
  });

  it("asks for a longer warm-up when WIP is still falling at the start", () => {
    const check = warmupCheck(scenario((h) => 5 + 20 * Math.exp(-h / 3) + wiggle(h)));
    expect(check?.kind).toBe("extend");
    if (check?.kind === "extend") expect(check.hours).toBeGreaterThanOrEqual(5);
  });

  it("says the run is too short when WIP is still climbing at the end", () => {
    expect(warmupCheck(scenario((h) => h + wiggle(h)))).toEqual({ kind: "unsettled" });
  });

  it("says nothing with too few buckets", () => {
    expect(warmupCheck(scenario(() => 5, 4))).toBeNull();
  });
});
