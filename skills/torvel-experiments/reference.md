# Experiments reference: worked example

Torvel's tests run this example, so its calls and verdict are current. `"$revision"` stands for the `revision` from the previous reply and `"$experimentId"` for the `experimentId` of the last experiment.

## At higher demand, what raises output: a third operator or a second cutting machine?

The sample production line receives a part every 6 minutes. At that rate it keeps up, so no capacity change can raise throughput; an experiment would only say `no-difference`. The question is about demand rising to a part every 4 minutes (15 an hour). First make that a scenario, so the baseline stays as it is, then compare both changes against it on common seeds: 10 replications of 72 h after a 24 h warm-up.

Look before guessing. A 5-replication run of `high_demand` makes about 12.5 parts an hour: the raw stock queue grows to around 150 parts, and the assembly operators are busy 92% of the time. The obvious move is a third operator. But assembly has two slots and each needs one operator, so a third operator has nothing to work on. Raising a resource that no station can use is the simulation version of a cut that missed the part. The other candidate is a second cutting machine, which loses time to breakdowns and is blocked when the assembly buffer fills.

Expected: the third operator changes nothing at all; the second cutting machine raises throughput a little, and significantly after Holm's adjustment across the two candidates.

```json
{
  "example": "operator-or-cutter",
  "calls": [
    { "tool": "sample_open", "arguments": { "name": "production-line" } },
    { "tool": "model_inspect", "arguments": {} },
    {
      "tool": "scenario_create",
      "arguments": {
        "expectedRevision": "$revision",
        "scenario": {
          "id": "high_demand",
          "name": "A part every 4 minutes",
          "patches": [
            {
              "objectId": "src_raw",
              "path": ["interarrival"],
              "value": { "kind": "exponential", "mean": 4, "unit": "min" }
            }
          ]
        }
      }
    },
    {
      "tool": "experiment_run",
      "arguments": {
        "wait": true,
        "definition": {
          "name": "Operator or cutter at high demand",
          "baseline": "high_demand",
          "horizon": { "value": 96, "unit": "h" },
          "warmup": { "value": 24, "unit": "h" },
          "replications": 10,
          "candidates": [
            {
              "id": "ops3",
              "label": "Third operator",
              "scenario": "high_demand",
              "patches": [{ "objectId": "pool_operators", "path": ["capacity"], "value": 3 }]
            },
            {
              "id": "cut2",
              "label": "Second cutting machine",
              "scenario": "high_demand",
              "patches": [{ "objectId": "proc_cutting", "path": ["capacity"], "value": 2 }]
            }
          ],
          "objectives": [
            {
              "metric": { "scope": "system", "metric": "throughputPerHour" },
              "direction": "maximize"
            }
          ]
        }
      }
    },
    { "tool": "results_get", "arguments": { "experimentId": "$experimentId" } }
  ],
  "check": [
    { "path": "verdict.kind", "equals": "best" },
    { "path": "verdict.best.arm", "equals": "cut2" },
    { "path": "arms.id=baseline.metrics.0.value.mean", "min": 11, "max": 14 },
    { "path": "arms.id=cut2.metrics.0.vsBaseline.judged.significant", "equals": true },
    { "path": "arms.id=cut2.metrics.0.vsBaseline.judged.familySize", "equals": 2 },
    { "path": "arms.id=ops3.metrics.0.vsBaseline.mean", "equals": 0 },
    { "path": "arms.id=ops3.metrics.0.vsBaseline.judged.significant", "equals": false }
  ]
}
```

## Reading it

- Report the verdict: `best`, naming `cut2`, the second cutting machine.
- Give its paired difference as `vsBaseline.mean ± half` (about +0.5 parts an hour), with `judged.level`: Holm judged the stronger of the two comparisons at 97.5%, so `half` is that wider interval, not a plain 95% one.
- Say that the third operator made exactly no difference (`vsBaseline.mean` is 0, and the same on every seed): assembly cannot use a third operator with two slots.
- Say what was compared (two candidates, one Holm family of two) and how much evidence there is (10 replications each). Never call `cut2` the optimum; it is the best of the options tried.
- Note that even with two cutting machines the line makes well under 15 parts an hour, so assembly (two slots, operators on two shifts) still limits it. A third assembly slot together with a third operator is the next experiment.
