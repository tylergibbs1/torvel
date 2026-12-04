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
