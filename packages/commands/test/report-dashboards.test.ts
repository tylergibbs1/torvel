import { ExperimentId, RunId } from "@torvel/persistence";
import { describe, expect, it } from "vitest";
import { experimentReportHtml, runReportHtml } from "../src/report.ts";
import { ok, session } from "./helpers.ts";

// Stacked and scatter tiles, axis settings, and an experiment's dashboards in HTML reports.

const DATASETS = [
  {
    id: "raw",
    name: "Raw queue",
    expr: 'contents("q_raw")',
    sample: { kind: "interval", every: { value: 30, unit: "min" } },
  },
  {
    id: "buf",
    name: "Assembly buffer",
    expr: 'contents("q_buffer")',
    sample: { kind: "interval", every: { value: 30, unit: "min" } },
  },
];

const DASHBOARD = {
  id: "flow",
  name: "Flow",
  items: [
    {
      id: "tp",
      chart: { kind: "kpi", metric: { scope: "system", metric: "throughputPerHour" } },
    },
    {
      id: "use",
      chart: {
        kind: "bar",
        metrics: [
          { scope: "object", objectId: "proc_cutting", metric: "utilizationCalendar" },
          // Not in the model: left out of the experiment rather than failing it.
          { scope: "object", objectId: "gone", metric: "utilizationCalendar" },
        ],
      },
    },
    { id: "both", width: 3, chart: { kind: "stacked", datasets: ["raw", "buf"] } },
    {
      id: "pair",
      width: 2,
      chart: { kind: "scatter", x: "raw", y: "buf" },
      axes: { xTitle: "Raw parts waiting", yMin: 0, yMax: 4 },
    },
  ],
};

async function prepared() {
  const s = session();
  await ok(s, "sample.open", { name: "production-line" });
  const rev = async () => (await ok<{ revision: number }>(s, "project.info")).revision;
  for (const dataset of DATASETS)
    await ok(s, "results.dataset_set", { dataset, expectedRevision: await rev() });
  await ok(s, "results.dashboard_set", { dashboard: DASHBOARD, expectedRevision: await rev() });
  return s;
}

const svgs = (html: string, label: RegExp) =>
  [...html.matchAll(/<svg viewBox="[^"]+" role="img" aria-label="([^"]+)">(.*?)<\/svg>/g)].filter(
    (m) => label.test(m[1] as string),
  );

describe("run report dashboards", () => {
  it("draws stacked layers with a legend and a scatter within its fixed axes", async () => {
    const s = await prepared();
    const { runId } = await ok<{ runId: string }>(s, "simulation.start", {
      replications: 2,
      seed: 3,
      horizon: { value: 8, unit: "h" },
      warmup: { value: 30, unit: "min" },
      wait: true,
    });
    const run = await s.getRun(RunId.parse(runId));
    const html = runReportHtml(run, s.requireDoc().files, "2026-01-01T00:00:00.000Z");

    const [stack] = svgs(html, /^Stacked time plot of Raw queue, Assembly buffer$/);
    expect(stack?.[2]?.match(/<polygon/g)).toHaveLength(2);
    expect(stack?.[2]).toContain('stroke-dasharray="6 3"');
    expect(html).toMatch(/<div class="legend">.*Raw queue.*Assembly buffer.*<\/div>/);

    const [pair] = svgs(html, /^Assembly buffer against Raw queue$/);
    const body = pair?.[2] ?? "";
    expect(body).toContain(">Raw parts waiting<");
    expect(body).toContain(">Assembly buffer<");
    const points = Number(html.match(/(\d+) points from 2 replication/)?.[1]);
    expect(body.match(/<circle/g)).toHaveLength(points);
    // Every dot lies within the plot: the fixed range clamps what falls outside it.
    const ys = [...body.matchAll(/<circle cx="[\d.]+" cy="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(Math.max(...ys)).toBeLessThanOrEqual(212 - 28);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(22);
  }, 60_000);
});

describe("experiment report dashboards", () => {
  it("tracks and compares each dashboard metric across arms, baseline first", async () => {
    const s = await prepared();
    const { experimentId } = await ok<{ experimentId: string }>(s, "experiment.run", {
      definition: {
        name: "Second operator",
        horizon: { value: 8, unit: "h" },
        replications: 4,
        candidates: [
          { id: "ops3", patches: [{ objectId: "pool_operators", path: ["capacity"], value: 3 }] },
        ],
        objectives: [
          { metric: { scope: "system", metric: "throughputPerHour" }, direction: "maximize" },
        ],
      },
      wait: true,
    });
    const result = await s.getExperiment(ExperimentId.parse(experimentId));
    const html = experimentReportHtml(
      experimentId,
      result,
      s.requireDoc().files.project,
      "2026-01-01T00:00:00.000Z",
    );
    expect(html).toContain("<h2>Dashboards by arm</h2>");
    // The bar's metric was not an objective: the experiment tracked it for the dashboard.
    expect(result.metrics.map((m) => m.key)).toContain("object.proc_cutting.utilizationCalendar");
    expect(result.metrics.map((m) => m.key)).not.toContain("object.gone.utilizationCalendar");
    const charts = svgs(html, /by arm$/);
    // The unknown object's metric has no chart, only a note.
    expect(charts.map((c) => c[1])).toEqual([
      "Throughput by arm",
      expect.stringMatching(/^Cutting: .* by arm$/),
    ]);
    expect(html).toContain("No arm has a value for this metric.");
    const [chart] = charts;
    const body = chart?.[2] ?? "";
    const labels = [...body.matchAll(/text-anchor="end">([^<]+)</g)].map((m) => m[1]);
    expect(labels[0]).toMatch(/\(baseline\)$/);
    expect(labels).toHaveLength(result.arms.length);
    // One whisker per arm with an interval; the baseline a ring, the candidate a filled dot.
    expect(body.match(/<line /g)).toHaveLength(result.arms.length);
    expect(body.match(/fill="#FFFFFF"/g)).toHaveLength(1);
    // Time plots describe one run, so the stacked and scatter tiles are not compared.
    expect(html).not.toContain("Stacked time plot");
  }, 120_000);

  it("leaves the section out when the project has no dashboards", async () => {
    const s = session();
    await ok(s, "sample.open", { name: "production-line" });
    const { experimentId } = await ok<{ experimentId: string }>(s, "experiment.run", {
      definition: {
        name: "Plain",
        horizon: { value: 2, unit: "h" },
        replications: 2,
        candidates: [
          { id: "ops3", patches: [{ objectId: "pool_operators", path: ["capacity"], value: 3 }] },
        ],
        objectives: [
          { metric: { scope: "system", metric: "throughputPerHour" }, direction: "maximize" },
        ],
      },
      wait: true,
    });
    const result = await s.getExperiment(ExperimentId.parse(experimentId));
    const html = experimentReportHtml(experimentId, result, s.requireDoc().files.project, "x");
    expect(html).not.toContain("Dashboards by arm");
  }, 60_000);
});
