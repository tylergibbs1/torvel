import { StudyDefinition, type StudyDefinitionInput } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { createInProcessExecutor, startStudy } from "../src/index.ts";
import { mmc, runStudy } from "./study-helpers.ts";

const WAIT = { scope: "system", metric: "queueWaitMean" } as const;
const UTIL = { scope: "object", objectId: "service", metric: "utilizationCalendar" } as const;
const SLOTS = { id: "slots", objectId: "service", path: ["capacity"] };

const base = {
  name: "Staffing",
  horizon: { value: 4, unit: "h" },
  warmup: { value: 1, unit: "h" },
} as const;

describe("studies", () => {
  it("sweeps a grid as one arm per point, every arm on the same seeds", async () => {
    const res = await runStudy({
      ...base,
      replications: 2,
      factors: [{ ...SLOTS, domain: { kind: "integer", min: 4, max: 6 } }],
      method: { kind: "sweep", design: { kind: "grid", levels: 3 } },
      metrics: [WAIT],
    });
    expect(res.study?.analysis.kind).toBe("sweep");
    expect(res.arms.map((a) => a.id)).toEqual(["baseline", "pt_1", "pt_2", "pt_3"]);
    expect(res.study?.analysis).toMatchObject({
      points: [{ values: { slots: 4 } }, { values: { slots: 5 } }, { values: { slots: 6 } }],
    });
    for (const arm of res.arms) expect(arm.replications.map((r) => r.seed)).toEqual(res.seeds);
    // Point slots=4 is the baseline model, so with common random numbers it reproduces it exactly.
    expect(res.arms[1]?.summaries[0]?.estimate).toEqual(res.arms[0]?.summaries[0]?.estimate);
    expect(res.study?.statement).toMatch(/names no winner/);
  });

  it("is deterministic: the same definition gives the same result", async () => {
    const def: StudyDefinitionInput = {
      ...base,
      replications: 2,
      factors: [{ ...SLOTS, domain: { kind: "integer", min: 4, max: 8 } }],
      method: { kind: "sweep", design: { kind: "lhs", points: 4 } },
      metrics: [WAIT],
    };
    expect(await runStudy(def)).toEqual(await runStudy(def));
  });

  it("runs replications until the half-width target and says when it stopped", async () => {
    const res = await runStudy({
      ...base,
      method: {
        kind: "precision",
        target: { kind: "relative", value: 0.1 },
        initialReplications: 5,
        maxReplications: 60,
      },
      metrics: [UTIL],
    });
    const a = res.study?.analysis;
    if (a?.kind !== "precision") throw new Error("not a precision study");
    expect(a.met).toBe(true);
    const check = a.checks[0];
    expect(check?.halfWidth).toBeLessThanOrEqual(check?.required ?? 0);
    // The rule stops at the first n that meets the target: n − 1 replications did not.
    expect(res.arms[0]?.replications).toHaveLength(a.replications);
  });

  it("reports a precision target it cannot reach as not met", async () => {
    const res = await runStudy({
      ...base,
      method: {
        kind: "precision",
        target: { kind: "absolute", value: 1e-9 },
        initialReplications: 5,
        maxReplications: 6,
      },
      metrics: [WAIT],
    });
    expect(res.study?.analysis).toMatchObject({ kind: "precision", met: false, replications: 6 });
    expect(res.study?.statement).toMatch(/not met after 6 replications/);
  });

  it("rejects factors on unknown objects before running anything", () => {
    const started = startStudy({
      project: mmc(),
      definition: StudyDefinition.parse({
        ...base,
        factors: [
          {
            id: "x",
            objectId: "nope",
            path: ["capacity"],
            domain: { kind: "integer", min: 1, max: 2 },
          },
        ],
        method: { kind: "sweep", design: { kind: "grid" } },
        metrics: [WAIT],
      }),
      executor: createInProcessExecutor(),
    });
    expect(started.ok).toBe(false);
  });

  it("bounds a design's size in the schema", () => {
    const parsed = StudyDefinition.safeParse({
      ...base,
      factors: Array.from({ length: 4 }, (_, i) => ({
        ...SLOTS,
        id: `f${i}`,
        domain: { kind: "continuous", min: 0, max: 1 },
      })),
      method: { kind: "sweep", design: { kind: "grid", levels: 20 } },
      metrics: [WAIT],
    });
    expect(parsed.success).toBe(false);
  });
});
