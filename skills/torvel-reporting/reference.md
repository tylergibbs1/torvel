# Reporting reference

## A minimal reproduction script

The smallest reproduction is usually: a new project, one `model_apply` with only the objects involved, and one run at a fixed seed. Written as tool calls it fits in a report and the maintainer can replay it with `torvel script` or any MCP client. Torvel's tests run this one, so its shape is current.

```json
{
  "example": "minimal-repro",
  "calls": [
    { "tool": "system_version", "arguments": {} },
    { "tool": "project_new", "arguments": { "name": "Repro" } },
    {
      "tool": "model_apply",
      "arguments": {
        "expectedRevision": "$revision",
        "ops": [
          { "op": "add_entity_type", "entityType": { "id": "part", "name": "Part" } },
          {
            "op": "add_object",
            "object": {
              "id": "src",
              "kind": "Source",
              "name": "Arrivals",
              "entityType": "part",
              "interarrival": { "kind": "constant", "value": 1, "unit": "min" }
            }
          },
          { "op": "add_object", "object": { "id": "out", "kind": "Sink", "name": "Done" } },
          { "op": "connect", "from": "src", "to": "out" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 1,
        "seed": 1,
        "horizon": { "value": 1, "unit": "h" }
      }
    },
    { "tool": "results_get", "arguments": { "runId": "$runId" } }
  ],
  "check": [{ "path": "system.completions.mean", "min": 59, "max": 61 }]
}
```

By hand: one part a minute for an hour is 60 parts (the first arrives at time zero, so 60 or 61 depending on the boundary).

The template for the written report is in `reference/report-template.md`.

## Checking a number before calling it wrong

A mean that looks off is often a long tail, a warm-up that is too short, or a run that has not settled. Record the run with `observe`, then look at its time series and distribution, and find earlier runs to compare with. `results_series` gives the time-weighted series with a 95% band across replications, an MSER-5 warm-up suggestion and a batch-means interval from one long replication. `results_distribution` gives per-entity percentiles: pooled over every observation (within 1%, no interval) and across replications (with a 95% interval, the one to quote). `results_query` finds past runs and experiment arms by scenario, patch or metric level. Torvel's tests run this example.

```json
{
  "example": "series-and-distribution",
  "calls": [
    { "tool": "sample_open", "arguments": { "name": "production-line" } },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 3,
        "seed": 1,
        "horizon": { "value": 24, "unit": "h" },
        "warmup": { "value": 0, "unit": "s" },
        "observe": { "buckets": 48, "tallies": true }
      }
    },
    { "tool": "results_series", "arguments": { "runId": "$runId" } },
    {
      "tool": "results_query",
      "arguments": {
        "kind": "run",
        "where": [
          { "metric": { "scope": "system", "metric": "throughputPerHour" }, "op": ">", "value": 0 }
        ]
      }
    },
    {
      "tool": "results_distribution",
      "arguments": { "runId": "$runId", "tally": { "kind": "cycleTime", "entityTypeId": "part" } }
    }
  ],
  "check": [
    { "path": "method", "equals": "per-entity" },
    { "path": "replications", "equals": 3 },
    { "path": "percentiles.2.pooled", "min": 0 },
    { "path": "percentiles.2.acrossReplications.kind", "equals": "interval" }
  ]
}
```

Read the series before trusting a steady-state mean: if `warmup.reliable` is false or `steadyState.fullWindow.verdict` is `correlated`, the run is too short for a long-run claim. Report the percentile with its `acrossReplications` interval, not the pooled value alone.

## Recording more, and handing results to a person

- **Datasets** (`results_dataset_set`): a time series of any expression (`wip()`, `contents("q_raw")`, `state("proc_assembly") = "busy"`), sampled at each change or every interval, over the whole run. Read one with `results_series {runId, series: {kind: "dataset", datasetId}}`: interval samples get a 95% band across replications and a warm-up suggestion; change samples are one replication as recorded.
- **Statistics** (`results_statistic_set`): a tally per entity at an object (count, sum, mean, min, max) or the time-weighted level of an expression (mean, min, max, final), over [warm-up, end]. A statistic is a metric, `{scope: "statistic", statisticId, metric}`, so experiments, `expect` and `results_query` take it.
- **Dashboards** (`results_dashboard_set`): tiles of figures, time plots, stacked plots, scatter plots (one dataset against another), histograms and bars, saved in project.json, so the model hash does not change. Send the whole dashboard to add, move, edit or remove a tile; plotted tiles take `axes` (titles, a fixed y range). The user sees them in Results, following the timeline's playhead while a run is on it, and in the HTML report.
- **Reports**: `results_export {runId, format: "html", path}` writes one self-contained page: key results, dashboards, statistics, assumptions, patches, uncertainty and provenance. For an experiment (`experimentId`), every figure and bar metric on the dashboards is compared across arms with its 95% interval; `experiment_run` tracks those metrics for you.
- **Run database**: each stored run keeps its inputs, seeds, engine version and outputs. `results_query` filters runs by scenario, patch or metric; `groupBy` (scenario, engine version, model hash or one patch path) summarises each group, and `base` adds a Welch comparison of every group with that one.

Datasets and statistics never draw a random number or schedule an event: a run with them is bit-identical to one without. Torvel's tests run this example.

```json
{
  "example": "dataset-statistic-dashboard",
  "calls": [
    { "tool": "sample_open", "arguments": { "name": "production-line" } },
    {
      "tool": "results_dataset_set",
      "arguments": {
        "expectedRevision": "$revision",
        "dataset": {
          "id": "raw_queue",
          "name": "Raw queue",
          "expr": "contents(\"q_raw\")",
          "sample": { "kind": "interval", "every": { "value": 30, "unit": "min" } }
        }
      }
    },
    {
      "tool": "results_statistic_set",
      "arguments": {
        "expectedRevision": "$revision",
        "statistic": { "kind": "level", "id": "wip_level", "name": "WIP level", "value": "wip()" }
      }
    },
    {
      "tool": "results_dashboard_set",
      "arguments": {
        "expectedRevision": "$revision",
        "dashboard": {
          "id": "main",
          "name": "Main",
          "items": [
            {
              "id": "wip",
              "chart": {
                "kind": "kpi",
                "metric": { "scope": "statistic", "statisticId": "wip_level", "metric": "mean" }
              }
            },
            {
              "id": "queue",
              "width": 3,
              "chart": { "kind": "timePlot", "datasets": ["raw_queue"] }
            }
          ]
        }
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 3,
        "seed": 1,
        "horizon": { "value": 8, "unit": "h" },
        "warmup": { "value": 30, "unit": "min" }
      }
    },
    {
      "tool": "results_series",
      "arguments": { "runId": "$runId", "series": { "kind": "dataset", "datasetId": "raw_queue" } }
    }
  ],
  "check": [
    { "path": "dataset.name", "equals": "Raw queue" },
    { "path": "dataset.sampling", "equals": "interval" },
    { "path": "points.0.mean", "min": 0 }
  ]
}
```

Then `results_export {runId, format: "html", path: "report.html"}` gives the user the page, and `results_query {kind: "run", groupBy: "scenario"}` sets this run beside earlier ones.
