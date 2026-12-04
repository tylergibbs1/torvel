import { describe, expect, it } from "vitest";
import { AGENT, err, ok, session } from "./helpers.ts";

const rev = async (s: ReturnType<typeof session>) =>
  (await ok<{ revision: number }>(s, "project.info")).revision;

async function opened() {
  const s = session();
  await ok(s, "sample.open", { name: "production-line" });
  s.agentPolicy = { granted: new Set(["read", "write", "run"]), requireApproval: new Set() };
  return s;
}

const RAW_QUEUE = {
  id: "raw_queue",
  name: "Raw queue",
  expr: 'contents("q_raw")',
  sample: { kind: "interval", every: { value: 30, unit: "min" } },
};

interface Series {
  bucketSeconds: number | null;
  replications: number;
  points: { timeSeconds: number; mean: number; ci95: unknown }[];
  dataset: { name: string; sampling: string; samples: number; final: number } | null;
  warmup: unknown;
  csv: string | null;
}

describe("datasets and statistics", () => {
  it("are recorded by runs, read with results.series and summarized as metrics", async () => {
    const s = await opened();
    await ok(
      s,
      "results.dataset_set",
      { expectedRevision: await rev(s), dataset: RAW_QUEUE },
      AGENT,
    );
    await ok(
      s,
      "results.dataset_set",
      {
        expectedRevision: await rev(s),
        dataset: {
          id: "assembly_busy",
          name: "Assembly busy",
          expr: 'state("proc_assembly") = "busy"',
        },
      },
      AGENT,
    );
    await ok(
      s,
      "results.statistic_set",
      {
        expectedRevision: await rev(s),
        statistic: {
          kind: "tally",
          id: "shipped",
          name: "Shipped",
          at: "sink_shipped",
          value: "1",
        },
      },
      AGENT,
    );
    const { runId } = await ok<{ runId: string }>(s, "simulation.start", {
      replications: 3,
      seed: 1,
      horizon: { value: 8, unit: "h" },
      warmup: { value: 0, unit: "s" },
      wait: true,
    });
    const interval = await ok<Series>(s, "results.series", {
      runId,
      series: { kind: "dataset", datasetId: "raw_queue" },
      format: "csv",
    });
    expect(interval.bucketSeconds).toBe(1800);
    expect(interval.points).toHaveLength(16);
    expect(interval.points[1]?.timeSeconds).toBe(1800);
    expect(interval.dataset).toMatchObject({
      name: "Raw queue",
      sampling: "interval",
      samples: 16,
    });
    expect(interval.csv?.split("\r\n")).toHaveLength(17);

    const change = await ok<Series>(s, "results.series", {
      runId,
      series: { kind: "dataset", datasetId: "assembly_busy" },
      replication: 2,
    });
    expect(change.bucketSeconds).toBeNull();
    expect(change.warmup).toBeNull();
    expect(change.points.every((p) => p.ci95 === null && (p.mean === 0 || p.mean === 1))).toBe(
      true,
    );

    const missing = await err(s, "results.series", {
      runId,
      series: { kind: "dataset", datasetId: "nope" },
    });
    expect(missing.message).toContain("it has: raw_queue, assembly_busy");

    // A tally of 1 at the shipping sink counts what the sink counts.
    const got = await ok<{
      statistics: Record<string, Record<string, { mean: number }>>;
      objects: { id: string; metrics: Record<string, { mean: number }> }[];
    }>(s, "results.get", { runId, responseFormat: "concise" });
    const detailed = await ok<{ summary: { metrics: Record<string, { mean: number }> } }>(
      s,
      "results.get",
      { runId, responseFormat: "detailed" },
    );
    expect(Object.keys(got.statistics.shipped ?? {})).toEqual([
      "count",
      "sum",
      "mean",
      "min",
      "max",
    ]);
    expect(detailed.summary.metrics["statistic.shipped.count"]?.mean).toBeGreaterThan(0);
    expect(got.statistics.shipped?.mean?.mean).toBe(1);
  });

  it("refuse an invalid expression with the reason, and undo like any edit", async () => {
    const s = await opened();
    const before = await ok<{ modelHash: string }>(s, "project.info");
    const bad = await err(
      s,
      "results.dataset_set",
      { expectedRevision: await rev(s), dataset: { ...RAW_QUEUE, expr: 'contents("q_rw")' } },
      AGENT,
    );
    expect(bad.code).toBe("invalid_input");
    expect(bad.message).toContain("did you mean q_raw?");
    const draw = await err(
      s,
      "results.statistic_set",
      {
        expectedRevision: await rev(s),
        statistic: { kind: "level", id: "noise", name: "Noise", value: "uniform(0, 1)" },
      },
      AGENT,
    );
    expect(draw.message).toContain("cannot");

    await ok(s, "results.dataset_set", { expectedRevision: await rev(s), dataset: RAW_QUEUE });
    expect((await ok<{ modelHash: string }>(s, "project.info")).modelHash).not.toBe(
      before.modelHash,
    );
    await ok(s, "results.dataset_remove", { expectedRevision: await rev(s), id: "raw_queue" });
    // Removing the last one drops the list, so the model hashes as it did before.
    expect((await ok<{ modelHash: string }>(s, "project.info")).modelHash).toBe(before.modelHash);
    await ok(s, "history.undo", { expectedRevision: await rev(s) });
    const project = await ok<{ project: { model: { datasets?: { id: string }[] } } }>(
      s,
      "project.get",
    );
    expect(project.project.model.datasets?.map((d) => d.id)).toEqual(["raw_queue"]);
    const gone = await err(s, "results.statistic_remove", {
      expectedRevision: await rev(s),
      id: "x",
    });
    expect(gone.code).toBe("not_found");
  });
});

describe("dashboards", () => {
  it("are saved with the project outside the model, replaced whole and undone", async () => {
    const s = await opened();
    const before = await ok<{ modelHash: string }>(s, "project.info");
    const dashboard = {
      id: "overview",
      name: "Overview",
      items: [
        {
          id: "throughput",
          chart: { kind: "kpi", metric: { scope: "system", metric: "throughputPerHour" } },
        },
        { id: "queue", width: 2, chart: { kind: "timePlot", datasets: ["raw_queue"] } },
      ],
    };
    await ok(s, "results.dashboard_set", { expectedRevision: await rev(s), dashboard }, AGENT);
    await ok(s, "results.dashboard_set", {
      expectedRevision: await rev(s),
      dashboard: { ...dashboard, items: dashboard.items.slice(0, 1) },
    });
    const read = async () =>
      (await ok<{ project: { dashboards?: { items: unknown[] }[] } }>(s, "project.get")).project
        .dashboards;
    expect((await read())?.[0]?.items).toHaveLength(1);
    expect((await ok<{ modelHash: string }>(s, "project.info")).modelHash).toBe(before.modelHash);
    await ok(s, "history.undo", { expectedRevision: await rev(s) });
    expect((await read())?.[0]?.items).toHaveLength(2);
    await ok(s, "results.dashboard_remove", { expectedRevision: await rev(s), id: "overview" });
    expect(await read()).toBeUndefined();
    const dup = await err(s, "results.dashboard_set", {
      expectedRevision: await rev(s),
      dashboard: { ...dashboard, items: [dashboard.items[0], dashboard.items[0]] },
    });
    expect(dup.message).toContain('duplicate item id "throughput"');
  });
});
