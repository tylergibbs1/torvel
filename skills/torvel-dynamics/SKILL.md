---
name: torvel-dynamics
description: Build, check and run system dynamics (stock-and-flow) models with the sd tools, agent-based (statechart) models with the abm tools, and either joined to the open project with the hybrid tools, and judge their numbers. Read this before modelling aggregate feedback (backlogs, markets, epidemics) or populations of interacting individuals.
---

# System dynamics and agent-based models

Pass the whole model in each call. `sample_model` returns bundled ones to start from.

## System dynamics

1. Model JSON: `time {start, stop, dt, units}`, `method` (`euler` or `rk4`), `stocks [{name, initial, inflows, outflows, units}]`, `flows [{name, equation, units}]`, `auxes [{name, equation, lookup?}]`, `parameters [{name, value, units}]`, `lookups [{name, points}]`. Equations use XMILE syntax: `+ - * / ^`, `IF c THEN a ELSE b`, `MIN`, `MAX`, `EXP`, `LN`, `STEP`, `RAMP`, `PULSE`, `DELAY1`, `DELAY3`, `DELAYN`, `SMTH1`, `SMTH3`, `SMTHN`, `TIME`, and lookups called by name.
2. `sd_validate {source: {format: "json", model}}` lists every problem with its path. Give stocks, flows and parameters `units`: a flow must be its stock's units per time unit.
3. `sd_run {source, overrides?, outputs?, points?}` returns `times`, `series` and `final`; `overrides` changes parameters for one run.
4. Check the step: halve `dt` and run again. If a final value moves more than about 0.1 %, keep the smaller `dt`. `dt` should be a quarter to a tenth of the shortest time constant.
5. `sd_convert {source: {format: "xmile", text}, to: "json"}` imports XMILE; `to: "xmile"` exports.

Traps: a loop of auxes and flows with no stock or delay is refused (add a stock or `SMTH1`). `DELAY3` conserves material, `SMTH3` adjusts an expectation. Use `rk4` for smooth models, Euler when `IF`, `STEP` or `PULSE` switch often.

## Agent-based

1. Model JSON: `time {units, stop, sampleEvery}`, `environment` (`none`, `grid`, `continuous`, `network`), `agentTypes [{name, variables, states, initial, transitions}]`, `populations [{type, count, state?, variables?}]`.
2. A transition is `{from, to?, trigger, actions}`. Triggers: `timeout {after}`, `rate {rate}` (exponential), `condition {when}`, `message {message}`; the first three take a `guard`. Without `to` it is internal: the state's other timers keep running. Actions: `set`, `add`, `send {message, to}` (`self`, `neighbors`, `randomNeighbor`, `randomAgent`, `all`) and `move`.
3. `abm_validate {model}`, then `abm_run {model, replications, seed?}`. Results are per agent type, then state: `runs[i].final`, `mean`, and `first.counts` over time.
4. One run is one sample. Use 10 or more replications and report the mean with its spread. Equal `hash` means identical runs.

Traps: conditions are checked after every instant until none fires, so two conditions that undo each other end in a `livelock` error. Neighbour quantities need an environment other than `none`.

## Joining the process model

`hybrid_run {model: {sd?, abm?, couplings}}` runs them with the open project on one clock. Couplings: `arrivals {source, rate}` (an SD variable sets a source's Poisson rate per step), `measure {measure, parameter}` (WIP, an object's occupancy or the completion rate sets an SD parameter), `capacity {object, units}` (an SD variable sets a processor's slots or a pool's units; work in service finishes) and `agentSource {source}` (agents `release` entities there and get `onComplete` when they leave). Each `stop` must equal the project's horizon; check with `hybrid_validate`.

`reference.md` has worked examples that Torvel's tests run.
