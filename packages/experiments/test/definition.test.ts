import {
  ExperimentDefinition,
  type ExperimentDefinitionInput,
  generateJsonSchemas,
} from "@unbuilt/contracts";
import { describe, expect, it } from "vitest";
import { expandGrid, parseExperimentDefinition } from "../src/index.ts";

const base: ExperimentDefinitionInput = {
  name: "Assembly capacity",
  horizon: { value: 24, unit: "h" },
  replications: 5,
  objectives: [{ metric: { scope: "system", metric: "throughputPerHour" }, direction: "maximize" }],
};

const values = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe("experiment definition", () => {
  it("fills defaults: baseline, zero warm-up, sequential seeds from 1", () => {
    const d = ExperimentDefinition.parse(base);
    expect(d.baseline).toBe("baseline");
    expect(d.warmup).toEqual({ value: 0, unit: "s" });
    expect(d.seedPolicy).toEqual({ kind: "sequential", baseSeed: 1 });
  });

  it("rejects a grid above its cap with an actionable message", () => {
    const r = parseExperimentDefinition({
      ...base,
      grid: {
        maxCandidates: 100,
        factors: [
          { objectId: "proc_assembly", path: ["capacity"], values: values(10) },
          { objectId: "pool_operators", path: ["capacity"], values: values(20) },
        ],
      },
    });
    expect(r.ok).toBe(false);
    const message = r.ok ? "" : (r.issues[0]?.message ?? "");
    expect(message).toContain("200 candidates (10 x 20)");
    expect(message).toContain("maxCandidates 100");
    expect(message).toMatch(/remove factor values or raise maxCandidates \(at most 1000\)/);
    expect(r.ok ? [] : r.issues[0]?.path).toEqual(["grid", "maxCandidates"]);
  });

  it("accepts a grid at its cap, and caps the total number of runs", () => {
    const grid = {
      maxCandidates: 100,
      factors: [{ objectId: "proc_assembly", path: ["capacity"], values: values(100) }],
    };
    expect(parseExperimentDefinition({ ...base, grid }).ok).toBe(true);
    const tooMany = parseExperimentDefinition({ ...base, grid, replications: 10_000 });
    expect(tooMany.ok ? "" : tooMany.issues.map((i) => i.message).join()).toMatch(
      /1010000 replication runs \(101 arms x 10000\)/,
    );
  });

  it("requires one explicit seed per replication and unique candidate ids", () => {
    const r = parseExperimentDefinition({
      ...base,
      seedPolicy: { kind: "explicit", seeds: [1, 2] },
      candidates: [{ id: "a" }, { id: "a" }],
    });
    const messages = r.ok ? [] : r.issues.map((i) => i.message);
    expect(messages.some((m) => m.includes("one seed per replication (5), got 2"))).toBe(true);
    expect(messages.some((m) => m.includes('duplicate candidate id "a"'))).toBe(true);
  });

  it("rejects candidates named baseline and experiments that track nothing", () => {
    expect(parseExperimentDefinition({ ...base, candidates: [{ id: "baseline" }] }).ok).toBe(false);
    expect(parseExperimentDefinition({ ...base, objectives: [] }).ok).toBe(false);
  });

  it("is published as JSON Schema", () => {
    const schemas = generateJsonSchemas();
    expect(JSON.stringify(schemas.experimentDefinition)).toContain("maxCandidates");
    expect(JSON.stringify(schemas.experimentResult)).toContain("bestObserved");
  });
});

describe("expandGrid", () => {
  it("expands the full factorial with the last factor fastest", () => {
    const d = ExperimentDefinition.parse({
      ...base,
      grid: {
        idPrefix: "cap",
        factors: [
          { objectId: "proc_assembly", path: ["capacity"], values: [2, 3] },
          { objectId: "pool_operators", path: ["capacity"], values: [2, 3, 4] },
        ],
      },
    });
    if (d.grid === undefined) throw new Error("grid missing");
    const cands = expandGrid(d.grid);
    expect(cands.map((c) => c.id)).toEqual(["cap_1", "cap_2", "cap_3", "cap_4", "cap_5", "cap_6"]);
    expect(cands.map((c) => c.patches.map((p) => p.value))).toEqual([
      [2, 2],
      [2, 3],
      [2, 4],
      [3, 2],
      [3, 3],
      [3, 4],
    ]);
    expect(cands[4]?.label).toBe("proc_assembly.capacity=3, pool_operators.capacity=3");
  });
});
