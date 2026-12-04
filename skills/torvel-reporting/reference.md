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
