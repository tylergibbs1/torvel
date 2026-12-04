---
name: torvel-modeling
description: Build or change a discrete-event model in Torvel from a plain description, find its bottleneck, and verify every edit with numbers. Read this before anything beyond a single edit.
---

# Modelling a line in Torvel

## Workflow

1. **Look first.** `model_inspect {}` gives every object with its name, the connections, validation counts and the `revision` your next edit needs.
2. **Plan the numbers before you edit.** Write down arrival rate, service times and capacities, then the result you expect: utilization of a station is arrival rate × mean service time ÷ capacity, and a stable line's throughput equals its arrival rate. If a station's utilization would be 1 or more, it is the bottleneck and its queue grows without limit.
3. **Build in a few calls.** One `model_apply {expectedRevision, ops}` can add the entity type, every object and every connection; all ops apply or none do. Preview a risky change with `model_diff {ops}`, which changes nothing.
4. **Verify after each edit.** Read the `validation` and `newIssues` in the reply. When an edit introduces new validation issues, `model_apply` returns an error result with `applied: true`: the change is in the model. Do not send it again; fix forward with another `model_apply`, or undo with `history_undo`.
5. **Run and compare with your plan.** `simulation_start {wait: true, replications: 5, seed: 1, expect: [...]}` then `results_get {runId}`. Put the numbers from step 2 in `expect` so a run that misses them comes back as an error instead of a silent success.

## Seeing what the user sees

When the user points at something on screen, `view_capture {}` shows you their open tab with a caption naming what is in it (`no_view` without a window; see `reference.md`).

## Finding the bottleneck

Run the model and read `results_get`. A queue that keeps growing sits in front of the constraint. High `utilizationCalendar` alone is not proof: a station blocked by a full buffer downstream looks idle, and a busy resource pool helps nothing if its stations have no free slot. Confirm with an experiment on a scenario (skill `torvel-experiments`), never by editing the baseline.

## Known traps

- Durations are objects: `{"value": 8, "unit": "h"}`; units are ms, s, min and h. A bare number is rejected.
- `lognormal` takes the mean and standard deviation of the value itself (`mean`, `sd`), not of its logarithm. `mu` and `sigma` are accepted only as a pair and replace `mean` and `sd`.
- The horizon includes the warm-up. Statistics cover the time from the end of the warm-up to the horizon, so an 8 h horizon with a 1 h warm-up measures 7 h. The warm-up must be shorter than the horizon.
- Capacity on a station that is not the bottleneck changes nothing. If the line is limited by arrivals, no capacity edit raises throughput.
- Object kinds accept display labels and aliases (`Service`, `Queue`, `Source`, `Sink`, `Select Output`); the reply shows the stored kind.
- Every edit needs the current `expectedRevision`. A `conflict` error means someone else (often the user in the app) changed the model: re-read with `model_inspect`, check your edit still makes sense, then retry with the new revision.
- `utilizationCalendar` counts off-shift time and breaks as idle, so a two-shift station looks less busy than it is on shift.

## Finding other commands

`find_commands {query}` lists matching commands with their parameters; `call_command {command, params}` runs any of them. `reference.md` in this skill has worked examples (Seize and Release, `set_schedule` shifts), run in Torvel's tests.
