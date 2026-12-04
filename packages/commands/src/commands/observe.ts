import {
  Dashboard,
  DashboardId,
  Dataset,
  DatasetId,
  MAX_DASHBOARDS,
  MAX_OBSERVERS,
  Project,
  Statistic,
  StatisticId,
  TorvelError,
} from "@torvel/contracts";
import type { ProjectFiles } from "@torvel/persistence";
import { z } from "zod";
import { type CommandContext, defineEdit } from "../command.ts";
import { diffProjects, SemanticDiff } from "../diff.ts";
import type { Session } from "../session.ts";
import { currentFiles, ValidationSummary, validationSummary } from "./shared.ts";

// What a run records beyond the built-in metrics (datasets and user statistics, in the model)
// and how Results arranges it (dashboards, in project.json). Every change is one undo step.

const Changed = z
  .object({ revision: z.number().int(), diff: SemanticDiff, validation: ValidationSummary })
  .strict();

type Keyed = { readonly id: string };

/** `list` with `item` added, or replacing the one with its id. */
const upsert = <T extends Keyed>(list: readonly T[], item: T): T[] =>
  list.some((x) => x.id === item.id)
    ? list.map((x) => (x.id === item.id ? item : x))
    : [...list, item];

/** `list` without `id`; an id it lacks is an error naming what is there. */
function without<T extends Keyed>(list: readonly T[], id: string, what: string): T[] {
  if (!list.some((x) => x.id === id)) {
    const have = list.map((x) => x.id).join(", ") || "none";
    throw new TorvelError("not_found", `No ${what} "${id}" (have: ${have}).`);
  }
  return list.filter((x) => x.id !== id);
}

type ModelList = "datasets" | "statistics";

/**
 * The project with the model's `list` replaced. An empty list is dropped, so a model without
 * observers hashes as it did before it had any. The item `changed` is refused when its own
 * fields are invalid (an expression that does not type, a tally where nothing enters), naming
 * why; problems elsewhere in the model do not block it.
 */
function withModelList(
  files: ProjectFiles,
  list: ModelList,
  items: readonly Keyed[],
  changed: string | null,
): ProjectFiles {
  if (items.length > MAX_OBSERVERS) {
    throw new TorvelError("invalid_input", `A model holds at most ${MAX_OBSERVERS} ${list}.`);
  }
  const { [list]: _drop, ...model } = files.project.model;
  const project = Project.parse({
    ...files.project,
    model: items.length === 0 ? model : { ...model, [list]: items },
  });
  const next = { ...files, project };
  if (changed === null) return next;
  const at = items.findIndex((x) => x.id === changed);
  const own = validationSummary(next).issues.filter(
    (i) =>
      i.severity === "error" && i.path?.[0] === "model" && i.path[1] === list && i.path[2] === at,
  );
  if (own.length > 0) {
    throw new TorvelError("invalid_input", own.map((i) => i.message).join("; "), own);
  }
  return next;
}

function withDashboards(files: ProjectFiles, dashboards: readonly Dashboard[]): ProjectFiles {
  if (dashboards.length > MAX_DASHBOARDS) {
    throw new TorvelError("invalid_input", `A project holds at most ${MAX_DASHBOARDS} dashboards.`);
  }
  const { dashboards: _drop, ...rest } = files.project;
  return {
    ...files,
    project: Project.parse(dashboards.length === 0 ? rest : { ...rest, dashboards }),
  };
}

const datasetsOf = (f: ProjectFiles) => f.project.model.datasets ?? [];
const statisticsOf = (f: ProjectFiles) => f.project.model.statistics ?? [];
const dashboardsOf = (f: ProjectFiles) => f.project.dashboards ?? [];

/** The preview and handler of an edit that is a pure change of the project files. */
function filesEdit<I>(change: (files: ProjectFiles, input: I) => ProjectFiles) {
  return {
    preview: (input: I, session: Session) => {
      const files = currentFiles(session);
      return diffProjects(files, change(files, input));
    },
    handler: (input: I, ctx: CommandContext) => {
      const next = change(currentFiles(ctx.session), input);
      return { ...ctx.commit(next), validation: validationSummary(next) };
    },
  };
}

export const resultsDatasetSet = defineEdit({
  name: "results.dataset_set",
  title: "Record a dataset",
  use: "Use to record a value over time in every run (a queue length, a station's state, a count), to plot it or read it with results.series.",
  destructive: false,
  description:
    'Adds a dataset to the model, or replaces the one with its id. expr is an expression (docs/expressions.md) of number, duration or condition type, and may read the running model: wip(), completed(), arrivals(), contents("id"), entered("id"), exited("id"), state("id"); it may not draw random numbers. sample: {kind: "change"} (default) keeps a point whenever the value changes; {kind: "interval", every} keeps one every interval. maxPoints (default 500) thins long series evenly. Recording never changes a run\'s results. Refused, with the reason, when the expression does not type. Undoable.',
  ui: { label: "Record Dataset", icon: "timeline" },
  input: { dataset: Dataset },
  output: Changed,
  examples: [
    {
      title: "Queue length every minute",
      input: {
        expectedRevision: 3,
        dataset: {
          id: "raw_queue",
          name: "Raw queue",
          expr: 'contents("q_raw")',
          sample: { kind: "interval", every: { value: 1, unit: "min" } },
        },
      },
    },
    {
      title: "Assembly busy",
      input: {
        expectedRevision: 3,
        dataset: {
          id: "assembly_busy",
          name: "Assembly busy",
          expr: 'state("proc_assembly") = "busy"',
        },
      },
    },
  ],
  ...filesEdit((files, input: { dataset: Dataset }) =>
    withModelList(files, "datasets", upsert(datasetsOf(files), input.dataset), input.dataset.id),
  ),
});

export const resultsDatasetRemove = defineEdit({
  name: "results.dataset_remove",
  title: "Remove a dataset",
  use: "Use to stop recording a dataset.",
  destructive: true,
  description:
    "Removes a dataset from the model. Dashboards that plot it show it as missing. Undoable.",
  ui: { label: "Remove Dataset", icon: "trash" },
  input: { id: DatasetId },
  output: Changed,
  examples: [{ title: "Raw queue", input: { expectedRevision: 4, id: "raw_queue" } }],
  ...filesEdit((files, input: { id: DatasetId }) =>
    withModelList(files, "datasets", without(datasetsOf(files), input.id, "dataset"), null),
  ),
});

export const resultsStatisticSet = defineEdit({
  name: "results.statistic_set",
  title: "Add a statistic",
  use: "Use to measure something the built-in metrics do not: a value tallied per entity at an object, or a time-weighted level of any expression.",
  destructive: false,
  description:
    'Adds a user statistic to the model, or replaces the one with its id. {kind: "tally", at, value, when?}: value is evaluated for each entity object `at` accepts (it may read the entity\'s attributes and now()), counted when `when` holds; reports count, sum, mean, min, max. {kind: "level", value}: the value read after every event, averaged over time; reports mean, min, max, final. Both cover the observation window [warm-up, end] and may read the running model like datasets, never drawing. A statistic is a metric: {scope: "statistic", statisticId, metric} works in experiments, studies, expect and results.query. Refused, with the reason, when invalid. Undoable.',
  ui: { label: "Add Statistic", icon: "chart-bars" },
  input: { statistic: Statistic },
  output: Changed,
  examples: [
    {
      title: "Late parts at the exit",
      input: {
        expectedRevision: 3,
        statistic: {
          kind: "tally",
          id: "late",
          name: "Late parts",
          at: "sink_shipped",
          value: "1",
          when: "now() > 8 h",
        },
      },
    },
    {
      title: "Parts waiting for assembly",
      input: {
        expectedRevision: 3,
        statistic: {
          kind: "level",
          id: "waiting",
          name: "Waiting",
          value: 'contents("q_raw") + contents("q_buffer")',
        },
      },
    },
  ],
  ...filesEdit((files, input: { statistic: Statistic }) =>
    withModelList(
      files,
      "statistics",
      upsert(statisticsOf(files), input.statistic),
      input.statistic.id,
    ),
  ),
});

export const resultsStatisticRemove = defineEdit({
  name: "results.statistic_remove",
  title: "Remove a statistic",
  use: "Use to stop measuring a user statistic.",
  destructive: true,
  description:
    "Removes a user statistic from the model. Experiments and dashboards that use it report it missing. Undoable.",
  ui: { label: "Remove Statistic", icon: "trash" },
  input: { id: StatisticId },
  output: Changed,
  examples: [{ title: "Late parts", input: { expectedRevision: 4, id: "late" } }],
  ...filesEdit((files, input: { id: StatisticId }) =>
    withModelList(files, "statistics", without(statisticsOf(files), input.id, "statistic"), null),
  ),
});

export const resultsDashboardSet = defineEdit({
  name: "results.dashboard_set",
  title: "Arrange a dashboard",
  use: "Use to save a set of charts in Results (KPIs, time plots of datasets, histograms, bars) that every run is shown with and HTML reports draw.",
  destructive: false,
  description:
    'Adds a dashboard to the project, or replaces the one with its id (to add, move or remove a tile, send the whole dashboard). Tiles, in reading order: {kind: "kpi", metric}, {kind: "timePlot", datasets: [ids]}, {kind: "histogram", dataset, bins?}, {kind: "bar", metrics: [MetricRef]}, {kind: "stacked", datasets: [2 to 6 ids]}, {kind: "scatter", x, y}; width 1 to 3 columns; optional axes {xTitle, yTitle, yMin, yMax}. To edit one chart, send the dashboard with that item changed. Experiment reports compare each KPI and bar metric across arms. Dashboards live in project.json, outside the model, so they never change a model hash. Undoable.',
  ui: { label: "Arrange Dashboard", icon: "chart-bars" },
  input: { dashboard: Dashboard },
  output: Changed,
  examples: [
    {
      title: "Throughput and the raw queue",
      input: {
        expectedRevision: 5,
        dashboard: {
          id: "overview",
          name: "Overview",
          items: [
            {
              id: "throughput",
              chart: { kind: "kpi", metric: { scope: "system", metric: "throughputPerHour" } },
            },
            { id: "queue", width: 2, chart: { kind: "timePlot", datasets: ["raw_queue"] } },
          ],
        },
      },
    },
  ],
  ...filesEdit((files, input: { dashboard: Dashboard }) =>
    withDashboards(files, upsert(dashboardsOf(files), input.dashboard)),
  ),
});

export const resultsDashboardRemove = defineEdit({
  name: "results.dashboard_remove",
  title: "Remove a dashboard",
  use: "Use to delete a saved dashboard.",
  destructive: true,
  description: "Removes a dashboard from the project. Undoable.",
  ui: { label: "Remove Dashboard", icon: "trash" },
  input: { id: DashboardId },
  output: Changed,
  examples: [{ title: "Overview", input: { expectedRevision: 6, id: "overview" } }],
  ...filesEdit((files, input: { id: DashboardId }) =>
    withDashboards(files, without(dashboardsOf(files), input.id, "dashboard")),
  ),
});
