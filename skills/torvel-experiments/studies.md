# Studies: sweeps, sensitivity, optimization, calibration, precision

`experiment_study {wait, definition}` runs many design points of one scenario, each a patch of the model fields you list as `factors`, all on the same seeds. It stores the result as an experiment, so `results_get {experimentId}` reads it; its `study.statement` already says the method, the budget, the finding and how sure it is. Report that statement, not your own reading of the raw numbers. Methods and their sources: `docs/experiments-methods.md` in the Torvel repository.

A factor is `{id, objectId, path, domain}` with `domain` one of `{kind: "continuous", min, max}`, `{kind: "integer", min, max}` or `{kind: "categorical", values}`. Monte Carlo and calibration also read `distribution` (`uniform` by default, `triangular` with a `mode`, or `normal` with `mean` and `sd`, cut to the domain).

| Question                                              | `method.kind`                                                                      | What comes back                                                                                |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| How does the output change over these ranges?         | `sweep` (`design: {kind: "grid", levels}` or `{kind: "lhs", points}`)              | one arm per point with its 95% interval; no winner                                             |
| How uncertain is the output, given uncertain inputs?  | `monteCarlo` (`samples`)                                                           | output quantiles and the share of variance from parameters vs simulation noise                 |
| Which of many parameters matter?                      | `morris` (`trajectories`, `levels`)                                                | μ\* per factor with a bootstrap interval and a rank                                            |
| How much of the variance does each parameter explain? | `sobol` (`baseSamples` N; costs N(d + 2) points)                                   | first-order and total indices with intervals                                                   |
| What settings are best, under constraints?            | `optimize` (`objective`, `constraints`, `maxPoints`, `selection.indifferenceZone`) | the selected point with a probability-of-correct-selection guarantee, or the points still tied |
| Which parameter values reproduce what we observed?    | `calibrate` (`targets: [{metric, observed}]`)                                      | approximate posterior per factor with 95% credible interval and an identifiability flag        |
| How many replications do I need?                      | `precision` (`target: {kind: "relative" or "absolute", value}`)                    | the replications at which every metric's interval met the target                               |

## Worked example: the leanest staffing that keeps output at 7.5 parts an hour

Torvel's tests run this example. The sample production line makes about 7.9 parts an hour when assembly has two stations and two operators. Fewer of either drops output to about 6. More operators or stations than two each only sit idle. So the busiest operators that still give 7.5 an hour should be exactly two. Maximising operator utilisation under a throughput floor finds it.

Expected: the selected point has 2 operators. With 2 operators a third assembly station has no one to run it, so 2 and 3 stations behave identically on every seed; one is selected and the other is listed under `duplicates`.

An earlier version of this example used a floor of 8, from a 5-replication run that showed 8.2. With 10 to 30 replications the same points make 7.9, so no point met 8 and the study said so. Five replications are not enough to judge a floor that close.

```json
{
  "example": "leanest-staffing",
  "calls": [
    { "tool": "sample_open", "arguments": { "name": "production-line" } },
    {
      "tool": "experiment_study",
      "arguments": {
        "wait": true,
        "definition": {
          "name": "Leanest staffing",
          "horizon": { "value": 48, "unit": "h" },
          "warmup": { "value": 8, "unit": "h" },
          "replications": 5,
          "factors": [
            {
              "id": "operators",
              "objectId": "pool_operators",
              "path": ["capacity"],
              "domain": { "kind": "integer", "min": 1, "max": 4 }
            },
            {
              "id": "assembly",
              "objectId": "proc_assembly",
              "path": ["capacity"],
              "domain": { "kind": "integer", "min": 1, "max": 3 }
            }
          ],
          "method": {
            "kind": "optimize",
            "objective": {
              "metric": {
                "scope": "object",
                "objectId": "pool_operators",
                "metric": "utilizationCalendar"
              },
              "direction": "maximize"
            },
            "constraints": [
              {
                "metric": { "scope": "system", "metric": "throughputPerHour" },
                "op": ">=",
                "threshold": 7.5
              }
            ],
            "maxPoints": 40,
            "selection": { "finalists": 3, "indifferenceZone": 0.02 }
          }
        }
      }
    },
    { "tool": "results_get", "arguments": { "experimentId": "$experimentId" } }
  ],
  "check": [
    { "path": "study.method", "equals": "optimize" },
    { "path": "study.analysis.selection.outcome", "equals": "selected" },
    { "path": "study.analysis.selection.selectedValues.operators", "equals": 2 }
  ]
}
```

### Reading it

- Quote `study.statement`: it names the selected point, its utilisation with a 95% interval, the guarantee (probability of correct selection at least 0.95 when the best beats the rest by at least the indifference zone, 0.02 here) and the budget.
- The statement says whether the selected point meets the throughput floor at 95% confidence. When it reads "inconclusive", say so; if the floor matters, run a `precision` study on that point or raise the replications.
- The statement also says how many replications the search used per point: it raises them when re-evaluated points change rank by more than chance, which means noise was deciding the ranking (`searchReplications` caps it).
- It is the best of the points evaluated, not a proven optimum; here the space has only 12 points and the search saw 10 of them.

## Worked example: how many replications pin throughput to within 2%?

```json
{
  "example": "throughput-precision",
  "calls": [
    { "tool": "sample_open", "arguments": { "name": "production-line" } },
    {
      "tool": "experiment_study",
      "arguments": {
        "wait": true,
        "definition": {
          "name": "Throughput to 2%",
          "horizon": { "value": 48, "unit": "h" },
          "warmup": { "value": 8, "unit": "h" },
          "method": {
            "kind": "precision",
            "target": { "kind": "relative", "value": 0.02 },
            "maxReplications": 100
          },
          "metrics": [{ "scope": "system", "metric": "throughputPerHour" }]
        }
      }
    },
    { "tool": "results_get", "arguments": { "experimentId": "$experimentId" } }
  ],
  "check": [
    { "path": "study.analysis.met", "equals": true },
    { "path": "study.analysis.replications", "min": 10, "max": 100 }
  ]
}
```

Report the replication count with the target and say it is a sequential rule: the stated 95% can be slightly optimistic, which is why it starts from 10 replications.

## Known traps

- Patching a whole distribution needs a categorical factor whose values are distributions; to vary one parameter, point `path` inside it (`["processTime", "mode"]`). A patch that makes the model invalid (a triangular mode outside min..max) fails that point only, and the result says which.
- `sobol` and `morris` need ordered factors (continuous or integer). Their indices are computed on point means, so simulation noise adds to the variance; the statement reports how much.
- A study's `warmup` defaults to zero. Pass it.
- Optimization constraints are judged on point means during the search and on 95% intervals for the selected point; read both.
