import { describe, expect, it } from "vitest";
import { REFERENCE_FIXTURES } from "../src/index.ts";
import { describeVerdict, judgeEquivalence } from "../src/oracle/equivalence.ts";
import { mmcPool, mmcPoolExtraSlots } from "../src/reference/queueing.ts";
import { analyticMetric, completedReplications, expectDeterministic, run } from "./helpers.ts";

describe("PRD §9 reference suite", () => {
  for (const fixture of REFERENCE_FIXTURES) {
    if (fixture.kind === "deterministic") {
      it(`${fixture.id}: matches the hand calculation`, () => {
        const [rep] = completedReplications(run(fixture.project, fixture.layout));
        if (!rep) throw new Error("no replication");
        expectDeterministic(rep.result, rep.trace, fixture.expected);
      });
    } else {
      it(`${fixture.id}: 99% intervals lie within each stated tolerance of the truth`, () => {
        const reps = completedReplications(run(fixture.project, fixture.layout)).map(
          (r) => r.result,
        );
        for (const r of reps) expect(r.conservation.balanced).toBe(true);
        for (const check of fixture.expected.checks) {
          const label = `${fixture.id} ${JSON.stringify(check.metric)} (${check.source})`;
          const samples = reps.map((r) => analyticMetric(r, check.metric));
          const verdict = judgeEquivalence(samples, check.trueValue, check.tolerance);
          const message = `${label}: ${describeVerdict(verdict, reps.length)}`;
          console.info(message);
          expect(verdict.kind, message).toBe("equivalent");
        }
      });
    }
  }
});

describe("F1: the pool, not the slot count, binds", () => {
  it("gives identical results with 3 or 5 slots in front of a 3-unit pool", () => {
    const results = [mmcPool, mmcPoolExtraSlots].map((f) =>
      completedReplications(
        run({ ...f.project, runSettings: { ...f.project.runSettings, replications: 5 } }),
      ).map(({ result: r }) => ({
        system: r.system,
        entityTypes: r.entityTypes,
        queue: r.objects["queue" as keyof typeof r.objects],
        pool: r.objects["op" as keyof typeof r.objects],
      })),
    );
    expect(results[1]).toEqual(results[0]);
  });
});
