import { RunId } from "@torvel/persistence";
import { describe, expect, it } from "vitest";
import { welch } from "../src/query-groups.ts";
import { ok, session } from "./helpers.ts";

const THROUGHPUT = "system.throughputPerHour";

interface Query {
  rows: {
    scenario: string;
    patches: unknown[];
    inputsRecorded: boolean;
    means: Record<string, number>;
  }[];
  groups:
    | {
        key: string;
        rows: number;
        metrics: Record<
          string,
          {
            n: number;
            mean: number;
            vsBase: { difference: number; ci95: { lower: number; upper: number } } | null;
          }
        >;
      }[]
    | null;
}

async function withRuns() {
  const s = session();
  await ok(s, "sample.open", { name: "production-line" });
  const start = (scenario: string, seed: number) =>
    ok<{ runId: string }>(s, "simulation.start", {
      scenario,
      replications: 2,
      seed,
      horizon: { value: 4, unit: "h" },
      warmup: { value: 0, unit: "s" },
      wait: true,
    });
  for (const [scenario, seed] of [
    ["baseline", 1],
    ["baseline", 11],
    ["baseline", 21],
    ["assembly_three_stations", 1],
    ["assembly_three_stations", 11],
  ] as const)
    await start(scenario, seed);
  return s;
}

describe("the run database", () => {
  it("groups runs and compares each group with a base by Welch's interval", async () => {
    const s = await withRuns();
    const q = await ok<Query>(s, "results.query", {
      kind: "run",
      groupBy: "scenario",
      base: "baseline",
    });
    expect(q.groups?.map((g) => [g.key, g.rows])).toEqual([
      ["baseline", 3],
      ["assembly_three_stations", 2],
    ]);
    const [base, other] = q.groups ?? [];
    expect(base?.metrics[THROUGHPUT]?.vsBase).toBeNull();
    const means = (scenario: string) =>
      q.rows.filter((r) => r.scenario === scenario).map((r) => r.means[THROUGHPUT] as number);
    const sample = (xs: number[]) => {
      const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
      const variance = xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1);
      return { n: xs.length, mean, variance };
    };
    const expected = welch(sample(means("assembly_three_stations")), sample(means("baseline")));
    expect(other?.metrics[THROUGHPUT]?.vsBase?.difference).toBeCloseTo(
      expected?.difference ?? NaN,
      12,
    );
    expect(other?.metrics[THROUGHPUT]?.vsBase?.ci95.lower).toBeCloseTo(
      expected?.ci95.lower ?? NaN,
      12,
    );

    // By a patched field: the baseline leaves proc_assembly.capacity alone.
    const byField = await ok<Query>(s, "results.query", {
      kind: "run",
      groupBy: { objectId: "proc_assembly", path: ["capacity"] },
    });
    expect(byField.groups?.map((g) => g.key).sort()).toEqual(["3", "unset"]);
  });

  it("keeps each run's patches as they were when it ran", async () => {
    const s = await withRuns();
    const scenario = (
      await ok<{ project: { scenarios: { id: string; patches: unknown[] }[] } }>(s, "project.get")
    ).project.scenarios.find((x) => x.id === "assembly_three_stations");
    const rev = (await ok<{ revision: number }>(s, "project.info")).revision;
    await ok(s, "scenario.update", {
      expectedRevision: rev,
      id: "assembly_three_stations",
      patches: [{ objectId: "proc_assembly", path: ["capacity"], value: 4 }],
    });
    const q = await ok<Query>(s, "results.query", {
      kind: "run",
      scenario: "assembly_three_stations",
    });
    expect(q.rows).toHaveLength(2);
    for (const row of q.rows) {
      expect(row.inputsRecorded).toBe(true);
      expect(row.patches).toEqual(scenario?.patches);
    }
  });

  it("reads a run stored before patches were recorded with its scenario's current ones, flagged", async () => {
    const s = await withRuns();
    const newest = s.memoryRuns().at(-1);
    if (newest === undefined) throw new Error("no run");
    const { patches: _old, ...manifest } = newest.manifest;
    await s.addRun({ ...newest, runId: RunId.parse("run_20200101000000000_aaaaaa"), manifest });
    const q = await ok<Query>(s, "results.query", {
      kind: "run",
      scenario: "assembly_three_stations",
      createdBefore: "2021-01-01T00:00:00.000Z",
    });
    expect(q.rows).toHaveLength(1);
    expect(q.rows[0]?.inputsRecorded).toBe(false);
    const current = s
      .requireDoc()
      .files.project.scenarios.find((x) => x.id === "assembly_three_stations");
    expect(q.rows[0]?.patches).toEqual(current?.patches);
  });
});

describe("Welch's interval", () => {
  it("matches a worked example", () => {
    // a: n 5, mean 10, s² 4; b: n 4, mean 8, s² 1 → se² = 0.8 + 0.25 = 1.05,
    // df = 1.05² / (0.8²/4 + 0.25²/3) = 1.1025 / 0.1808333… ≈ 6.0968.
    const w = welch({ n: 5, mean: 10, variance: 4 }, { n: 4, mean: 8, variance: 1 });
    expect(w?.difference).toBe(2);
    expect(w?.df).toBeCloseTo(6.0968, 3);
    // t(0.975, 6.0968) ≈ 2.4394, so the half-width is 2.4394 × √1.05 ≈ 2.4996.
    expect((w?.ci95.upper ?? 0) - 2).toBeCloseTo(2.4996, 2);
    expect(welch({ n: 1, mean: 1, variance: 0 }, { n: 3, mean: 0, variance: 1 })).toBeNull();
  });
});
