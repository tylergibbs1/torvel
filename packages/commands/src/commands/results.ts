import {
  Estimate,
  ExperimentResult,
  MetricRef,
  metricKey,
  PairedDifference,
  ReplicationResult,
  RunManifest,
  TorvelError,
} from "@torvel/contracts";
import {
  estimate,
  replicationsCsv as experimentReplicationsCsv,
  pairedDifference,
  summaryCsv,
} from "@torvel/experiments";
import {
  ExperimentId,
  isRunId,
  listResultIds,
  loadResultManifest,
  type ResultId,
  RunId,
  replicationsCsv,
  resultCreatedAt,
  serializeDocument,
  writeFileAtomic,
} from "@torvel/persistence";
import { z } from "zod";
import { defineCommand } from "../command.ts";
import { ConciseExperiment, ConciseRun, conciseExperiment, conciseRun } from "../concise.ts";
import { experimentReportHtml, runReportHtml } from "../report.ts";
import { ExperimentManifest, metricValues, RunSummary, summaryMetrics } from "../results.ts";
import type { Session } from "../session.ts";
import { ResponseFormat } from "./shared.ts";

const Target = {
  runId: RunId.optional().describe(
    "Simulation run id (from simulation.start with wait, or job.status).",
  ),
  experimentId: ExperimentId.optional().describe("Experiment id (from experiment.run)."),
};

type Target =
  | { readonly kind: "run"; readonly runId: RunId }
  | { readonly kind: "experiment"; readonly id: ExperimentId };

function target(input: {
  runId?: RunId | undefined;
  experimentId?: ExperimentId | undefined;
}): Target {
  if (input.runId !== undefined && input.experimentId === undefined) {
    return { kind: "run", runId: input.runId };
  }
  if (input.experimentId !== undefined && input.runId === undefined) {
    return { kind: "experiment", id: input.experimentId };
  }
  throw new TorvelError("invalid_input", "Pass exactly one of runId or experimentId");
}

const ResultEntry = z
  .object({
    id: z.string(),
    kind: z.enum(["run", "experiment"]),
    createdAt: z.string(),
    /** Scenario of a run, name of an experiment. */
    title: z.string(),
    status: z.string(),
    /** Whether it is stored in the project's runs/ folder (and so survives reopening). */
    stored: z.boolean(),
  })
  .strict();
type ResultEntry = z.infer<typeof ResultEntry>;

async function storedEntry(dir: string, id: ResultId): Promise<ResultEntry | null> {
  try {
    if (isRunId(id)) {
      const m = await loadResultManifest(dir, id, RunManifest);
      return entry(id, m.scenario, m.status, true);
    }
    const m = await loadResultManifest(dir, id, ExperimentManifest);
    return entry(id, m.name, m.status, true);
  } catch {
    // A damaged folder is skipped in listings; results.get on it reports the damage.
    return null;
  }
}

const entry = (id: ResultId, title: string, status: string, stored: boolean): ResultEntry => ({
  id,
  kind: isRunId(id) ? "run" : "experiment",
  createdAt: resultCreatedAt(id),
  title,
  status,
  stored,
});

export const resultsList = defineCommand({
  name: "results.list",
  title: "List results",
  use: "Use to find runIds and experimentIds, including results stored with the project from earlier sessions.",
  description:
    "Runs and experiments of this session plus those stored in the project's runs/ folder (kept across reopening), newest first, `limit` per page. Each entry names its scenario (run) or experiment. Use it to find a runId or experimentId for results.get, results.compare or results.export.",
  scope: "read",
  ui: { label: "Results", icon: "chart-bars" },
  input: {
    kind: z.enum(["run", "experiment"]).optional().describe("Only runs or only experiments."),
    limit: z.number().int().min(1).max(200).default(20),
    cursor: z.string().regex(/^\d+$/).optional().describe("nextCursor from the previous page."),
  },
  output: z
    .object({
      results: z.array(ResultEntry),
      /** Matching results across all pages. */
      total: z.number().int().nonnegative(),
      /** Pass as cursor for the next page; null on the last page. */
      nextCursor: z.string().nullable(),
    })
    .strict(),
  examples: [
    { title: "Latest 20", input: {} },
    { title: "Latest 5 experiments", input: { kind: "experiment", limit: 5 } },
  ],
  handler: async (input, { session }) => {
    const dir = session.document?.dir;
    const byId = new Map<string, ResultEntry>();
    if (dir) {
      for (const id of await listResultIds(dir)) {
        const e = await storedEntry(dir, id);
        if (e) byId.set(id, e);
      }
    }
    for (const r of session.memoryRuns()) {
      if (!byId.has(r.runId))
        byId.set(r.runId, entry(r.runId, r.manifest.scenario, r.manifest.status, false));
    }
    for (const x of session.memoryExperiments()) {
      if (!byId.has(x.experimentId)) {
        byId.set(
          x.experimentId,
          entry(x.experimentId, x.result.definition.name, x.result.status, false),
        );
      }
    }
    const all = [...byId.values()]
      .filter((e) => input.kind === undefined || e.kind === input.kind)
      .sort((a, b) => b.id.slice(4).localeCompare(a.id.slice(4)));
    const start = input.cursor === undefined ? 0 : Number(input.cursor);
    const end = start + input.limit;
    return {
      results: all.slice(start, end),
      total: all.length,
      nextCursor: end < all.length ? String(end) : null,
    };
  },
});

export const resultsGet = defineCommand({
  name: "results.get",
  title: "Get results",
  use: "Use to read a finished run's or experiment's metrics with their uncertainty.",
  description:
    'Results of a run (per-metric mean with 95% interval, per object with its name) or of an experiment (verdict, ranking, per-arm means and paired differences against the baseline, each judged within the Holm family of its metric). responseFormat "concise" returns just those, rounded; "detailed" adds the manifest (seeds, engine version, model hash, metric definitions) and, for experiments, per-replication values and assumptions. includeReplications (runs, detailed only) adds raw per-replication metrics.',
  scope: "read",
  ui: { label: "Get Results", icon: "chart-bars" },
  input: {
    ...Target,
    includeReplications: z.boolean().default(false),
    responseFormat: ResponseFormat,
  },
  agentDefaults: { responseFormat: "concise" },
  output: z.union([
    ConciseRun,
    ConciseExperiment,
    z
      .object({
        kind: z.literal("run"),
        runId: z.string(),
        manifest: RunManifest,
        summary: RunSummary,
        replications: z.array(ReplicationResult).nullable(),
      })
      .strict(),
    z
      .object({
        kind: z.literal("experiment"),
        experimentId: z.string(),
        /** Session revision it ran on; null when read back from a saved project. */
        revision: z.number().int().nullable(),
        /** The base model it ran on; equal to project.info's modelHash while its results are current. */
        baseModelHash: z.string().nullable(),
        result: ExperimentResult,
      })
      .strict(),
  ]),
  examples: [
    {
      title: "Run summary, concise",
      input: { runId: "run_20261202120000000_a1b2c3", responseFormat: "concise" },
    },
    { title: "Experiment result", input: { experimentId: "exp_20261202120000000_a1b2c3" } },
  ],
  handler: async (input, { session }) => {
    const t = target(input);
    const concise = input.responseFormat === "concise" && !input.includeReplications;
    if (t.kind === "experiment" && concise) {
      return conciseExperiment(t.id, await session.getExperiment(t.id));
    }
    if (t.kind === "run" && concise) {
      const objects = session.document?.files.project.model.objects ?? [];
      return conciseRun(await session.getRun(t.runId), objects);
    }
    if (t.kind === "experiment") {
      return {
        kind: "experiment" as const,
        experimentId: t.id,
        revision: session.experimentRevision(t.id),
        baseModelHash: await session.experimentBaseModelHash(t.id),
        result: await session.getExperiment(t.id),
      };
    }
    const run = await session.getRun(t.runId);
    return {
      kind: "run" as const,
      runId: run.runId,
      manifest: run.manifest,
      summary: run.summary,
      replications: input.includeReplications ? run.replications : null,
    };
  },
});

export const resultsCompare = defineCommand({
  name: "results.compare",
  title: "Compare runs",
  use: "Use to quantify the difference between two finished runs metric by metric.",
  description:
    "Compares two runs metric by metric: candidate minus base. When both used the same seed list the difference is paired per replication (common random numbers) with a 95% Student-t interval; otherwise only the separate estimates are reported. It judges nothing: with more than one candidate, use experiment.run, whose verdicts adjust for the number of comparisons (Holm).",
  scope: "read",
  ui: { label: "Compare Scenarios", icon: "compare" },
  input: {
    baseRunId: RunId,
    candidateRunId: RunId,
    metrics: z.array(MetricRef).max(200).optional().describe("Default: every summary metric."),
  },
  output: z
    .object({
      baseRunId: z.string(),
      candidateRunId: z.string(),
      paired: z.boolean(),
      metrics: z.array(
        z
          .object({
            metric: z.string(),
            base: Estimate,
            candidate: Estimate,
            difference: PairedDifference.nullable(),
          })
          .strict(),
      ),
      notes: z.array(z.string()),
    })
    .strict(),
  examples: [
    {
      title: "Throughput difference",
      input: {
        baseRunId: "run_20261202120000000_a1b2c3",
        candidateRunId: "run_20261202120500000_d4e5f6",
        metrics: [{ scope: "system", metric: "throughputPerHour" }],
      },
    },
  ],
  handler: async (input, { session }) => {
    const base = await session.getRun(input.baseRunId);
    const candidate = await session.getRun(input.candidateRunId);
    const seedsMatch =
      base.manifest.seeds.length === candidate.manifest.seeds.length &&
      base.manifest.seeds.every((s, i) => candidate.manifest.seeds[i] === s);
    const paired = seedsMatch && base.replications.length === candidate.replications.length;
    const notes: string[] = [];
    if (!paired)
      notes.push(
        "Seed lists differ, so differences are not paired; compare the separate intervals.",
      );
    if (base.manifest.engineVersion !== candidate.manifest.engineVersion) {
      notes.push(
        `Engine versions differ (${base.manifest.engineVersion} vs ${candidate.manifest.engineVersion}).`,
      );
    }
    const refs = input.metrics ?? summaryMetrics([...base.replications, ...candidate.replications]);
    const only = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);
    return {
      baseRunId: base.runId,
      candidateRunId: candidate.runId,
      paired,
      metrics: refs.map((ref) => {
        const b = metricValues(base.replications, ref);
        const c = metricValues(candidate.replications, ref);
        return {
          metric: metricKey(ref),
          base: estimate(only(b)),
          candidate: estimate(only(c)),
          difference: paired ? pairedDifference(base.manifest.scenario, c, b) : null,
        };
      }),
      notes,
    };
  },
});

async function exportContent(
  session: Session,
  t: Target,
  format: "csv" | "json" | "html",
  generatedAt: string,
): Promise<string> {
  const project = session.requireDoc().files.project;
  if (t.kind === "experiment") {
    const result = await session.getExperiment(t.id);
    if (format === "json") return serializeDocument({ experimentId: t.id, generatedAt, result });
    if (format === "csv") return `${summaryCsv(result)}\r\n${experimentReplicationsCsv(result)}`;
    return experimentReportHtml(t.id, result, project, generatedAt);
  }
  const run = await session.getRun(t.runId);
  if (format === "json") {
    return serializeDocument({
      runId: run.runId,
      generatedAt,
      manifest: run.manifest,
      summary: run.summary,
      replications: run.replications,
    });
  }
  if (format === "csv") return replicationsCsv(run.replications);
  return runReportHtml(run, session.requireDoc().files, generatedAt);
}

export const resultsExport = defineCommand({
  name: "results.export",
  title: "Export results",
  use: "Use when the user wants a file: CSV for spreadsheets, JSON for tools, HTML for a shareable report.",
  description:
    "Exports a run or experiment as csv (per-replication table), json (manifest + summary + replications) or html (one self-contained page: key results, the project's dashboards drawn as charts for a run, user statistics, inputs and assumptions, run configuration, uncertainty, limitations and provenance). Returns the content; with path, also writes the file.",
  scope: "export",
  effects: { destructive: true, idempotent: true, openWorld: true },
  ui: { label: "Export", icon: "download", toolbar: { group: "file", order: 4 }, key: "Mod+E" },
  input: { ...Target, format: z.enum(["csv", "json", "html"]), path: z.string().min(1).optional() },
  output: z
    .object({
      format: z.enum(["csv", "json", "html"]),
      content: z.string(),
      path: z.string().nullable(),
      bytes: z.number().int(),
    })
    .strict(),
  examples: [
    {
      title: "HTML report",
      input: { runId: "run_20261202120000000_a1b2c3", format: "html", path: "./report.html" },
    },
    {
      title: "Experiment CSV",
      input: { experimentId: "exp_20261202120000000_a1b2c3", format: "csv" },
    },
  ],
  handler: async (input, { session, actor }) => {
    const content = await exportContent(
      session,
      target(input),
      input.format,
      new Date().toISOString(),
    );
    let path: string | null = null;
    if (input.path !== undefined) {
      path = session.resolvePath(actor, input.path);
      await writeFileAtomic(path, content);
    }
    return { format: input.format, content, path, bytes: Buffer.byteLength(content) };
  },
});
