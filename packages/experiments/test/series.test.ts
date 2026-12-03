import { ExperimentResult } from "@unbuilt/contracts";
import { describe, expect, it } from "vitest";
import { createInProcessExecutor } from "../src/index.ts";
import { lineDefinition, run } from "./helpers.ts";

const STATES = [
  "busyFraction",
  "blockedFraction",
  "starvedFraction",
  "waitingResourceFraction",
  "downFraction",
  "offShiftFraction",
] as const;

describe("experiment state and WIP data", () => {
  it("reports each station's state fractions, which add up to the whole window", async () => {
    const result = await run(
      lineDefinition({
        replications: 2,
        candidates: [],
        constraints: [],
        metrics: STATES.map((metric) => ({ scope: "object", objectId: "proc_cutting", metric })),
      }),
      createInProcessExecutor(),
    );
    const rep = result.arms[0]?.replications[0];
    if (rep?.status !== "completed") throw new Error("replication did not complete");
    const total = STATES.reduce(
      (sum, m) => sum + (rep.values[`object.proc_cutting.${m}`] ?? Number.NaN),
      0,
    );
    expect(total).toBeCloseTo(1, 9);
    expect(rep.values["object.proc_cutting.offShiftFraction"]).toBeGreaterThan(0);
  });

  it("reports a bounded WIP band per arm when asked, and none otherwise", async () => {
    const result = await run(
      lineDefinition({ replications: 3, candidates: [], wipSeries: { buckets: 10 } }),
      createInProcessExecutor(),
    );
    expect(() => ExperimentResult.parse(result)).not.toThrow();
    const series = result.arms[0]?.wipSeries;
    expect(series?.bucketSeconds).toBe(4 * 3600);
    expect(series?.startSeconds).toBe(8 * 3600);
    expect(series?.points).toHaveLength(10);
    expect(series?.points.every((p) => p.kind === "interval" && p.n === 3)).toBe(true);

    const plain = await run(
      lineDefinition({ replications: 2, candidates: [] }),
      createInProcessExecutor(),
    );
    expect(plain.arms[0]?.wipSeries).toBeNull();
  });
});
