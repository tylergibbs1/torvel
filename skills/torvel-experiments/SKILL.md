---
name: torvel-experiments
description: Compare alternatives with experiments, read Holm-adjusted verdicts, assert expected KPIs, and run studies (sweeps, sensitivity, optimization, calibration, precision). Read before answering "does X improve Y", "which option is best" or "which settings fit".
---

# Experiments in Torvel

## When to use what

- **One what-if:** `scenario_create {expectedRevision, scenario: {id, name, patches}}` keeps the baseline untouched. Run it with `simulation_start {scenario, wait: true}`.
- **Is it really better?** `experiment_run {wait: true, definition}` runs the baseline and every candidate on the same seeds (common random numbers) and judges each paired difference. One run each is not evidence.
- **Ranges of parameter values:** `experiment_study {wait: true, definition}` (sweep, Monte Carlo, Morris, Sobol, optimize, calibrate, precision). See `studies.md`.
- **Routing policy (RL):** router rule `{kind: "external", to}`, then `env_reset` / `env_step`. See `policies.md`.
- **Several options:** list them all as `candidates` in one experiment; each one added makes all harder to call significant.
- **More machines:** `workers_connect` first; see `remote.md`.
- **Read-only project:** `viewer_set`, then run.

## Workflow

1. Say what you expect first: metric, direction, roughly how much.
2. Start with `experiment_run {wait: true, definition: {name, horizon, warmup, replications, candidates, objectives}}`. Ten replications is a fair start.
3. Read the reply with `results_get {experimentId}`, or `job_status {jobId}` while it runs.
4. Report the verdict, the paired difference with its interval, and the number of replications. Never report a "best" option the verdict does not name.

## Reading the result

- `verdict.kind` is `best` (one candidate beat the baseline and no other is indistinguishable from it), `tie` (several improved, leader within noise), `no-difference` (with `reason`: `within-noise`, `worse`, `unchanged` or `too-few-replications`) or `no-candidate`.
- Per arm and metric, `vsBaseline.mean` is candidate minus baseline, paired by seed. `vsBaseline.judged` says how it was judged: `method` is `holm`, `familySize` comparisons shared the 5% error budget; `significant` is true exactly when `adjustedP` (Holm-adjusted) is at most 0.05. `half` is the interval half-width at `judged.level`; that interval excludes zero exactly when the comparison is significant.
- `judged: null` means too few pairs to test; treat it as not significant.
- "Best observed" is never "proven optimal". Say which options were compared.

## Asserting expectations

Both `simulation_start` and `experiment_run` take `expect`, a list of `{metric, min?, max?, ciExcludes?}`. On an experiment, add `arm` (default: the baseline) and `of`: `"mean"` or `"difference"` (candidate minus baseline). A miss returns an error naming what was measured; the run is kept, so read it instead of re-running. Use `{"of": "difference", "ciExcludes": 0}` to require that a change moves the metric at all.

## Known traps

- An experiment's `warmup` defaults to zero, not to the project's run settings. Pass it explicitly.
- Patches use object ids and parameter paths: `{"objectId": "pool_operators", "path": ["capacity"], "value": 3}`.
- Raising capacity on a station that is not the bottleneck shows `no-difference`; that is a finding, not an error.
- Long experiments: without `wait`, poll `job_status {jobId}`; `job_cancel {jobId}` stops one and keeps finished replications.

`reference.md`, `studies.md` and `policies.md` have worked examples that Torvel's tests run.
