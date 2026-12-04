import {
  canonicalJson,
  type ExperimentResult,
  MetricRef,
  metricKey,
  ObjectId,
  type ParameterPatch,
  ScenarioRef,
  TorvelError,
} from "@torvel/contracts";
import { estimate } from "@torvel/experiments";
import {
  type ExperimentId,
  isRunId,
  listResultIds,
  type ResultId,
  type RunId,
  resultCreatedAt,
} from "@torvel/persistence";
import { z } from "zod";
import { defineCommand } from "../command.ts";
import { Group, GroupBy, groupRows } from "../query-groups.ts";
import { metricValues, type RunRecord } from "../results.ts";
import type { Session } from "../session.ts";

/** Most stored results one query reads; a project with more reports `truncated`. */
const MAX_SCANNED = 500;

const Where = z
  .object({
    metric: MetricRef,
    op: z.enum(["<=", "<", ">=", ">", "=="]),
    value: z.number().finite(),
  })
  .strict();
type Where = z.infer<typeof Where>;

const PatchFilter = z
  .object({
    objectId: ObjectId,
    path: z.array(z.string().min(1)).min(1),
    value: z.json(),
  })
  .strict();

const Row = z
  .object({
    id: z.string(),
    kind: z.enum(["run", "experiment"]),
    createdAt: z.string(),
    /** Run: its scenario. Experiment: its name. */
    title: z.string(),
    /** Experiment arm id; null for a run. */
    arm: ScenarioRef.nullable(),
    scenario: ScenarioRef,
    patches: z.array(
      z.object({ objectId: z.string(), path: z.array(z.string()), value: z.json() }),
    ),
    replications: z.number().int().nonnegative(),
    /** Run: its engine version and model hash. Null for an experiment arm. */
    engineVersion: z.string().nullable(),
    modelHash: z.string().nullable(),
    /**
     * False for a run stored before runs recorded their patches: `patches` are then its
     * scenario's current ones, which may have changed since.
     */
    inputsRecorded: z.boolean(),
    /** Mean across replications per requested metric key; null when the result lacks it. */
    means: z.record(z.string(), z.number().nullable()),
  })
  .strict();
type Row = z.infer<typeof Row>;

const holds = (mean: number | null, w: Where) => {
  if (mean === null) return false;
  switch (w.op) {
    case "<=":
      return mean <= w.value;
    case "<":
      return mean < w.value;
    case ">=":
      return mean >= w.value;
    case ">":
      return mean > w.value;
    case "==":
      return mean === w.value;
  }
};

const meanOf = (values: readonly (number | null)[]) => {
  const e = estimate(values.filter((v): v is number => v !== null));
  return e.kind === "empty" ? null : e.mean;
};

function runRow(
  run: RunRecord,
  patches: readonly ParameterPatch[],
  refs: readonly MetricRef[],
): Row {
  return {
    id: run.runId,
    kind: "run",
    createdAt: resultCreatedAt(run.runId),
    title: run.manifest.scenario,
    arm: null,
    scenario: run.manifest.scenario,
    patches: [...(run.manifest.patches ?? patches)],
    replications: run.replications.length,
    engineVersion: run.manifest.engineVersion,
    modelHash: run.manifest.modelHash,
    inputsRecorded: run.manifest.patches !== undefined,
    means: Object.fromEntries(
      refs.map((r) => [metricKey(r), meanOf(metricValues(run.replications, r))]),
    ),
  };
}

function experimentRows(
  id: ExperimentId,
  result: ExperimentResult,
  refs: readonly MetricRef[],
): Row[] {
  return result.arms.map((arm) => ({
    id,
    kind: "experiment" as const,
    createdAt: resultCreatedAt(id),
    title: result.definition.name,
    arm: arm.id,
    scenario: arm.scenario,
    patches: arm.patches,
    replications: arm.replications.filter((r) => r.status === "completed").length,
    engineVersion: null,
    modelHash: null,
    inputsRecorded: true,
    means: Object.fromEntries(
      refs.map((r) => {
        const key = metricKey(r);
        const s = arm.summaries.find((x) => x.metric === key);
        return [key, s === undefined || s.estimate.kind === "empty" ? null : s.estimate.mean];
      }),
    ),
  }));
}

async function allIds(session: Session): Promise<{ ids: ResultId[]; truncated: boolean }> {
  const ids = new Set<ResultId>();
  const dir = session.document?.dir;
  if (dir) for (const id of await listResultIds(dir)) ids.add(id);
  for (const r of session.memoryRuns()) ids.add(r.runId);
  for (const x of session.memoryExperiments()) ids.add(x.experimentId);
  const sorted = [...ids].sort((a, b) => b.slice(4).localeCompare(a.slice(4)));
  return { ids: sorted.slice(0, MAX_SCANNED), truncated: sorted.length > MAX_SCANNED };
}

export const resultsQuery = defineCommand({
  name: "results.query",
  title: "Query results",
  use: "Use to find past runs or experiment arms by scenario, parameter value or metric level, e.g. every run with throughput at least 40 per hour.",
  description:
    "Read-only run database over this project's runs and experiments (stored in runs/ and this session's), newest first. Filters are typed and combined with AND: kind, scenario (a run's scenario or an arm's), name (substring of an experiment's name), created range (ISO 8601), patch (an arm or run whose patches set objectId.path to value; runs record the patches in force when they ran, and older runs read their scenario's current ones, flagged inputsRecorded: false) and where (metric mean compared with a value). groupBy groups every matching row by scenario, engine version, model hash or a patched field's value, each group with the mean and 95% interval of its rows' means; base compares every other group with that one (Welch). Each row is a run or one experiment arm with the mean of each requested metric. An experiment only has the metrics it tracked; others read null. Scans at most the newest 500 results.",
  scope: "read",
  ui: { label: "Query Results", icon: "search" },
  input: {
    kind: z.enum(["run", "experiment"]).optional(),
    scenario: ScenarioRef.optional(),
    name: z.string().min(1).max(120).optional().describe("Substring of an experiment's name."),
    createdAfter: z.iso.datetime().optional(),
    createdBefore: z.iso.datetime().optional(),
    patch: PatchFilter.optional(),
    where: z.array(Where).max(5).default([]),
    metrics: z
      .array(MetricRef)
      .max(20)
      .default([{ scope: "system", metric: "throughputPerHour" }])
      .describe("Metrics to report per row; `where` metrics are added."),
    groupBy: GroupBy.optional(),
    base: z
      .string()
      .min(1)
      .optional()
      .describe(
        'With groupBy: the group every other is compared with (Welch interval on the row means), e.g. "baseline" or "2" for a patched value.',
      ),
    limit: z.number().int().min(1).max(100).default(20),
    cursor: z.string().regex(/^\d+$/).optional().describe("nextCursor from the previous page."),
  },
  output: z
    .object({
      rows: z.array(Row),
      /** Matching rows across all pages. */
      total: z.number().int().nonnegative(),
      nextCursor: z.string().nullable(),
      /** True when the project holds more results than one query scans. */
      truncated: z.boolean(),
      /** With groupBy: every matching row (all pages) grouped, the base group first. */
      groups: z.array(Group).nullable(),
    })
    .strict(),
  examples: [
    {
      title: "Runs with throughput of at least 40 per hour",
      input: {
        kind: "run",
        where: [{ metric: { scope: "system", metric: "throughputPerHour" }, op: ">=", value: 40 }],
      },
    },
    {
      title: "Every arm that ran two assemblers",
      input: {
        patch: { objectId: "proc_assembly", path: ["capacity"], value: 2 },
        metrics: [{ scope: "entityType", entityTypeId: "part", metric: "cycleTimeMean" }],
      },
    },
    {
      title: "Throughput by assembler count, against two",
      input: {
        kind: "run",
        groupBy: { objectId: "proc_assembly", path: ["capacity"] },
        base: "2",
      },
    },
  ],
  handler: async (input, { session }) => {
    if (input.createdAfter && input.createdBefore && input.createdAfter > input.createdBefore) {
      throw new TorvelError("invalid_input", "createdAfter is later than createdBefore.");
    }
    if (input.base !== undefined && input.groupBy === undefined) {
      throw new TorvelError("invalid_input", "base names a group: pass groupBy too.");
    }
    const listed = new Set(input.metrics.map(metricKey));
    const refs = [
      ...input.metrics,
      ...input.where.map((w) => w.metric).filter((m) => !listed.has(metricKey(m))),
    ];
    const scenarioPatches = new Map(
      (session.document?.files.project.scenarios ?? []).map((s) => [s.id as string, s.patches]),
    );
    const wantPatch = input.patch === undefined ? null : canonicalJson(input.patch);
    const { ids, truncated } = await allIds(session);
    const rows: Row[] = [];
    for (const id of ids) {
      const kind = isRunId(id) ? "run" : "experiment";
      if (input.kind !== undefined && input.kind !== kind) continue;
      const created = resultCreatedAt(id);
      if (input.createdAfter && created < input.createdAfter) continue;
      if (input.createdBefore && created > input.createdBefore) continue;
      let candidates: Row[];
      try {
        if (isRunId(id)) {
          const run = await session.getRun(id as RunId);
          candidates = [runRow(run, scenarioPatches.get(run.manifest.scenario) ?? [], refs)];
        } else {
          const result = await session.getExperiment(id as ExperimentId);
          if (
            input.name &&
            !result.definition.name.toLowerCase().includes(input.name.toLowerCase())
          )
            continue;
          candidates = experimentRows(id as ExperimentId, result, refs);
        }
      } catch {
        // A damaged result folder is skipped, as in results.list; results.get reports the damage.
        continue;
      }
      for (const row of candidates) {
        if (input.name && row.kind === "run") continue;
        if (
          input.scenario !== undefined &&
          row.scenario !== input.scenario &&
          row.arm !== input.scenario
        )
          continue;
        if (wantPatch !== null && !row.patches.some((p) => canonicalJson(p) === wantPatch))
          continue;
        if (!input.where.every((w) => holds(row.means[metricKey(w.metric)] ?? null, w))) continue;
        rows.push(row);
      }
    }
    const start = input.cursor === undefined ? 0 : Number(input.cursor);
    const end = start + input.limit;
    const groups =
      input.groupBy === undefined
        ? null
        : groupRows(rows, input.groupBy, refs.map(metricKey), input.base);
    if (input.base !== undefined && groups !== null && !groups.some((g) => g.key === input.base)) {
      throw new TorvelError(
        "not_found",
        `No group "${input.base}"; the groups are: ${groups.map((g) => g.key).join(", ") || "none"}.`,
      );
    }
    return {
      rows: rows.slice(start, end),
      total: rows.length,
      nextCursor: end < rows.length ? String(end) : null,
      truncated,
      groups,
    };
  },
});
