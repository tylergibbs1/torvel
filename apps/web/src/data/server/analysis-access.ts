import { Dashboard, DatasetSeries, Estimate, Model } from "@torvel/contracts";
import { z } from "zod";
import type { AnalysisAccess } from "../analysis.ts";
import type { ServerClient } from "./client.ts";

/** The parts of a detailed run result dashboards read; the rest of it stays unparsed. */
const RunDetail = z
  .object({
    runId: z.string(),
    manifest: z.object({ scenario: z.string() }).loose(),
    summary: z.object({ metrics: z.record(z.string(), Estimate) }).loose(),
    replications: z.array(
      z
        .object({
          datasets: z.record(z.string(), DatasetSeries).optional(),
          statistics: z.record(z.string(), z.object({ unit: z.string() }).loose()).optional(),
        })
        .loose(),
    ),
  })
  .loose();

const ProjectParts = z.object({ model: Model, dashboards: z.array(Dashboard).optional() }).loose();

/** What the source lends: serialised writes, the revision edits are based on, and revert. */
export interface ServerEdits {
  write<T>(fn: () => Promise<T>): Promise<T>;
  revision(): number;
  /** Rereads the server's revision after a write, as model edits do. */
  refresh(): Promise<void>;
  revert(revision: number): Promise<number>;
}

export function serverAnalysis(client: ServerClient, edits: ServerEdits): AnalysisAccess {
  const edit = (call: (expectedRevision: number) => Promise<{ revision: number }>) =>
    edits.write(async () => {
      const out = await call(edits.revision());
      await edits.refresh();
      return out.revision;
    });
  return {
    project: async () => {
      const { project } = await client.call("project.get", {});
      const parts = ProjectParts.parse(project);
      return { model: parts.model, dashboards: parts.dashboards ?? [] };
    },
    runs: async () =>
      (await client.call("results.list", { kind: "run", limit: 50 })).results.map((r) => ({
        runId: r.id,
        scenario: r.title,
        createdAt: r.createdAt,
        status: r.status,
      })),
    run: async (runId) => {
      const detail = RunDetail.parse(
        await client.call("results.get", { runId, includeReplications: true }),
      );
      const datasets: Record<string, DatasetSeries[]> = {};
      const statisticUnits: Record<string, string> = {};
      for (const r of detail.replications) {
        for (const [id, s] of Object.entries(r.statistics ?? {})) statisticUnits[id] = s.unit;
        for (const [id, s] of Object.entries(r.datasets ?? {})) {
          datasets[id] = [...(datasets[id] ?? []), s];
        }
      }
      return {
        runId: detail.runId,
        scenario: detail.manifest.scenario,
        replications: detail.replications.length,
        metrics: detail.summary.metrics,
        datasets,
        statisticUnits,
      };
    },
    runBatch: async () => {
      const out = await client.call("simulation.start", { mode: "batch", wait: true });
      if (out.runId === null) throw new Error(`The run ended ${out.status} without results`);
      return out.runId;
    },
    setDashboard: (dashboard) =>
      edit((expectedRevision) =>
        client.call("results.dashboard_set", { dashboard, expectedRevision }),
      ),
    removeDashboard: (id) =>
      edit((expectedRevision) => client.call("results.dashboard_remove", { id, expectedRevision })),
    setDataset: (dataset) =>
      edit((expectedRevision) => client.call("results.dataset_set", { dataset, expectedRevision })),
    revert: (revision) => edits.revert(revision),
  };
}
