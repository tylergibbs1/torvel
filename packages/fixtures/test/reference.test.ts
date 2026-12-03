import { describe, expect, it } from "vitest";
import { REFERENCE_FIXTURES } from "../src/index.ts";
import { completedReplications, expectDeterministic, meanCi, run, T_0995_DF29 } from "./helpers.ts";

describe("PRD §9 reference suite", () => {
  for (const fixture of REFERENCE_FIXTURES) {
    if (fixture.kind === "deterministic") {
      it(`${fixture.id}: matches the hand calculation`, () => {
        const [rep] = completedReplications(run(fixture.project));
        if (!rep) throw new Error("no replication");
        expectDeterministic(rep.result, rep.trace, fixture.expected);
      });
    } else {
      it(`${fixture.id}: ${fixture.expected.confidence * 100}% intervals contain the closed form`, () => {
        const reps = completedReplications(run(fixture.project)).map((r) => r.result);
        expect(reps).toHaveLength(30);
        const e = fixture.expected;
        const util = meanCi(
          reps.map(
            (r) =>
              r.objects[e.stationId as keyof typeof r.objects]?.utilization?.calendar ?? Number.NaN,
          ),
          T_0995_DF29,
        );
        const wip = meanCi(
          reps.map((r) => r.system.wip.mean ?? Number.NaN),
          T_0995_DF29,
        );
        const w = meanCi(
          reps.map(
            (r) =>
              r.entityTypes[e.entityTypeId as keyof typeof r.entityTypes]?.cycleTime?.mean ??
              Number.NaN,
          ),
          T_0995_DF29,
        );
        for (const r of reps) expect(r.conservation.balanced).toBe(true);
        expect(Math.abs(util.mean - e.utilization)).toBeLessThanOrEqual(util.half);
        expect(Math.abs(wip.mean - e.meanWip)).toBeLessThanOrEqual(wip.half);
        expect(Math.abs(w.mean - e.meanSystemTimeSeconds)).toBeLessThanOrEqual(w.half);
        // The interval must be informative, not merely wide enough to pass.
        expect(wip.half).toBeLessThan(0.1 * e.meanWip);
        expect(w.half).toBeLessThan(0.1 * e.meanSystemTimeSeconds);
        console.info(
          `M/M/1 rho: ${util.mean.toFixed(4)} ± ${util.half.toFixed(4)} (0.7), ` +
            `L: ${wip.mean.toFixed(3)} ± ${wip.half.toFixed(3)} (2.333), ` +
            `W: ${w.mean.toFixed(3)} ± ${w.half.toFixed(3)} s (3.333)`,
        );
      });
    }
  }
});
