import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { RunId } from "@torvel/persistence";
import { describe, expect, it } from "vitest";
import { runReportHtml } from "../src/report.ts";
import { ok, session } from "./helpers.ts";

const GOLDEN = new URL("./golden/report-run.html", import.meta.url);

/**
 * One run of the production line with datasets, statistics and a dashboard, reported as HTML.
 * The run is deterministic for its seed; the id, time and engine version are pinned so only a
 * change to the report or to the run's numbers moves the golden. Rewrite it with
 * TORVEL_UPDATE_GOLDEN=1 after checking the new page by eye.
 */
async function reportedRun(): Promise<string> {
  const s = session();
  await ok(s, "sample.open", { name: "production-line" });
  const rev = async () => (await ok<{ revision: number }>(s, "project.info")).revision;
  const edits: [string, Record<string, unknown>][] = [
    [
      "results.dataset_set",
      {
        dataset: {
          id: "raw_queue",
          name: "Raw queue",
          expr: 'contents("q_raw")',
          sample: { kind: "interval", every: { value: 30, unit: "min" } },
        },
      },
    ],
    [
      "results.dataset_set",
      {
        dataset: {
          id: "buffer",
          name: "Assembly buffer",
          expr: 'contents("q_buffer")',
          maxPoints: 40,
        },
      },
    ],
    [
      "results.statistic_set",
      {
        statistic: {
          kind: "tally",
          id: "late",
          name: "Shipped after 6 h",
          at: "sink_shipped",
          value: "1",
          when: "now() > 6 h",
        },
      },
    ],
    [
      "results.statistic_set",
      {
        statistic: {
          kind: "level",
          id: "waiting",
          name: "Waiting",
          value: 'contents("q_raw") + contents("q_buffer")',
        },
      },
    ],
    [
      "results.dashboard_set",
      {
        dashboard: {
          id: "overview",
          name: "Overview",
          items: [
            {
              id: "tp",
              chart: { kind: "kpi", metric: { scope: "system", metric: "throughputPerHour" } },
            },
            {
              id: "late",
              title: "Late shipments",
              chart: {
                kind: "kpi",
                metric: { scope: "statistic", statisticId: "late", metric: "count" },
              },
            },
            {
              id: "waiting",
              chart: {
                kind: "kpi",
                metric: { scope: "statistic", statisticId: "waiting", metric: "mean" },
              },
            },
            {
              id: "queues",
              title: "Queues over the shift",
              width: 3,
              chart: { kind: "timePlot", datasets: ["raw_queue", "buffer"] },
            },
            {
              id: "spread",
              title: "Raw queue lengths",
              width: 2,
              chart: { kind: "histogram", dataset: "raw_queue", bins: 8 },
            },
            {
              id: "use",
              title: "Utilization",
              chart: {
                kind: "bar",
                metrics: [
                  { scope: "object", objectId: "proc_cutting", metric: "utilizationCalendar" },
                  { scope: "object", objectId: "proc_assembly", metric: "utilizationCalendar" },
                ],
              },
            },
          ],
        },
      },
    ],
  ];
  for (const [command, input] of edits)
    await ok(s, command, { ...input, expectedRevision: await rev() });
  const { runId } = await ok<{ runId: string }>(s, "simulation.start", {
    replications: 3,
    seed: 7,
    horizon: { value: 8, unit: "h" },
    warmup: { value: 30, unit: "min" },
    wait: true,
  });
  const run = await s.getRun(RunId.parse(runId));
  const pinned = {
    ...run,
    runId: RunId.parse("run_20260101000000000_aaaaaa"),
    manifest: { ...run.manifest, engineVersion: "golden" },
  };
  return runReportHtml(pinned, s.requireDoc().files, "2026-01-01T00:00:00.000Z");
}

describe("the HTML run report", () => {
  it("matches its golden", async () => {
    const html = await reportedRun();
    if (!existsSync(GOLDEN) || process.env.TORVEL_UPDATE_GOLDEN === "1")
      writeFileSync(GOLDEN, html);
    expect(html).toBe(readFileSync(GOLDEN, "utf8"));
  });

  it("is one self-contained file: no script, no remote resource", async () => {
    const html = await reportedRun();
    expect(html).not.toMatch(/<script|<link|<img|<iframe|url\(|https?:\/\//i);
    expect(html).toContain("default-src 'none'");
    for (const part of ["Key results", "Overview", "User statistics", "Assumptions", "Limitations"])
      expect(html).toContain(part);
    expect(html.match(/<svg viewBox/g)?.length).toBeGreaterThanOrEqual(3);
  });
});
