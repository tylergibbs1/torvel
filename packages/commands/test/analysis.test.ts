import { describe, expect, it } from "vitest";
import { AGENT, err, ok, session } from "./helpers.ts";

const THROUGHPUT = { scope: "system", metric: "throughputPerHour" } as const;

async function observedRun() {
  const s = session();
  await ok(s, "sample.open", { name: "production-line" });
  const started = await ok<{ runId: string }>(s, "simulation.start", {
    replications: 3,
    seed: 5,
    horizon: { value: 24, unit: "h" },
    warmup: { value: 0, unit: "s" },
    observe: { buckets: 48, tallies: true },
    wait: true,
  });
  return { s, runId: started.runId };
}

interface SeriesOut {
  method: string;
  replications: number;
  points: { timeSeconds: number; mean: number; ci95: { lower: number; upper: number } | null }[];
  warmup: { method: string; suggestedSeconds: number; reliable: boolean } | null;
  steadyState: {
    fullWindow: { batches: number; verdict: string } | null;
    truncation: string;
    afterWarmup: { batches: number } | null;
  };
  csv: string | null;
}

describe("results.series", () => {
  it("returns a time-weighted band, a warm-up suggestion and batch means", async () => {
    const { s, runId } = await observedRun();
    const out = await ok<SeriesOut>(s, "results.series", { runId, format: "csv" });
    expect(out.method).toBe("time-weighted");
    expect(out.replications).toBe(3);
    expect(out.points).toHaveLength(48);
    expect(out.points[1]?.timeSeconds).toBe(1800);
    expect(out.points.every((p) => p.ci95 !== null)).toBe(true);
    expect(out.warmup?.method).toBe("MSER-5");
    expect(out.steadyState.fullWindow?.batches).toBe(20);
    expect(out.csv?.split("\r\n")).toHaveLength(49);
    const occupancy = await ok<SeriesOut>(s, "results.series", {
      runId,
      series: { kind: "occupancy", objectId: "proc_assembly" },
    });
    expect(occupancy.points).toHaveLength(48);
  });

  it("truncates the steady-state window only when asked and only at a reliable cut", async () => {
    const { s, runId } = await observedRun();
    const plain = await ok<SeriesOut>(s, "results.series", { runId });
    expect(plain.steadyState.truncation).toBe("none");
    expect(plain.steadyState.afterWarmup).toBeNull();
    const cut = await ok<SeriesOut>(s, "results.series", { runId, truncate: "mser" });
    if (cut.warmup?.reliable) {
      expect(cut.steadyState.truncation).toBe("mser");
      expect(cut.steadyState.afterWarmup).not.toBeNull();
    } else {
      expect(cut.steadyState.truncation).toBe("mser-unreliable");
      expect(cut.steadyState.afterWarmup).toBeNull();
    }
  });

  it("says how to record a series when the run has none", async () => {
    const s = session();
    await ok(s, "sample.open", { name: "production-line" });
    const { runId } = await ok<{ runId: string }>(s, "simulation.start", {
      replications: 1,
      horizon: { value: 1, unit: "h" },
      warmup: { value: 0, unit: "s" },
      wait: true,
    });
    const e = await err(s, "results.series", { runId });
    expect(e.code).toBe("not_found");
    expect(e.message).toContain("observe");
  });

  it("rejects observe on an interactive run", async () => {
    const s = session();
    await ok(s, "sample.open", { name: "production-line" });
    const e = await err(s, "simulation.start", { mode: "interactive", observe: { buckets: 10 } });
    expect(e.code).toBe("invalid_input");
  });
});

describe("results.distribution", () => {
  it("reports pooled and across-replication percentiles of a tally", async () => {
    const { s, runId } = await observedRun();
    const out = await ok<{
      method: string;
      observations: number;
      replications: number;
      histogram: { edges: number[]; counts: number[] };
      percentiles: { p: number; pooled: number; acrossReplications: { kind: string } }[];
    }>(s, "results.distribution", { runId, tally: { kind: "cycleTime", entityTypeId: "part" } });
    expect(out.method).toBe("per-entity");
    expect(out.replications).toBe(3);
    expect(out.histogram.counts.reduce((a, c) => a + c, 0)).toBe(out.observations);
    expect(out.percentiles.map((p) => p.p)).toEqual([0.5, 0.9, 0.95, 0.99]);
    const [p50, p90] = out.percentiles;
    expect(p50?.pooled).toBeLessThanOrEqual(p90?.pooled ?? 0);
    expect(p50?.acrossReplications.kind).toBe("interval");
    // The completed count matches the run's own cycle-time count.
    const run = await ok<{ replications: { entityTypes: { part: { completed: number } } }[] }>(
      s,
      "results.get",
      { runId, includeReplications: true },
    );
    const completed = run.replications.reduce((a, r) => a + r.entityTypes.part.completed, 0);
    expect(out.observations).toBe(completed);
  });
});

describe("results.query", () => {
  it("filters runs and experiment arms by metric and patch", async () => {
    const { s, runId } = await observedRun();
    await ok(s, "experiment.run", {
      wait: true,
      definition: {
        name: "Assembly capacity",
        horizon: { value: 2, unit: "h" },
        replications: 2,
        candidates: [
          { id: "cap2", patches: [{ objectId: "proc_assembly", path: ["capacity"], value: 2 }] },
        ],
        objectives: [{ metric: THROUGHPUT, direction: "maximize" }],
      },
    });
    type Rows = {
      rows: {
        id: string;
        kind: string;
        arm: string | null;
        means: Record<string, number | null>;
      }[];
      total: number;
    };
    const all = await ok<Rows>(s, "results.query", {}, AGENT);
    expect(all.total).toBe(3);
    const runs = await ok<Rows>(s, "results.query", { kind: "run" });
    expect(runs.rows.map((r) => r.id)).toEqual([runId]);
    const patched = await ok<Rows>(s, "results.query", {
      patch: { objectId: "proc_assembly", path: ["capacity"], value: 2 },
    });
    expect(patched.rows.map((r) => r.arm)).toEqual(["cap2"]);
    const tp = runs.rows[0]?.means["system.throughputPerHour"] ?? 0;
    const above = await ok<Rows>(s, "results.query", {
      kind: "run",
      where: [{ metric: THROUGHPUT, op: ">", value: tp }],
    });
    expect(above.total).toBe(0);
    const named = await ok<Rows>(s, "results.query", { name: "assembly" });
    expect(named.rows.every((r) => r.kind === "experiment")).toBe(true);
    expect(named.total).toBe(2);
  });
});
