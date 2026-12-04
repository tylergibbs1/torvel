---
name: torvel-dynamics
description: Build, check and run system dynamics (stock-and-flow) models in Torvel with the sd tools, and judge their numbers. Read this before modelling aggregate feedback such as backlogs, markets, hiring or epidemics.
---

# System dynamics

These models run without a project: pass the whole model in each call. The workbench has no canvas for them yet, so they are built here.

## Workflow

1. Write the model as JSON: `time {start, stop, dt, units}`, `method` (`euler` or `rk4`), `stocks [{name, initial, inflows, outflows, units}]`, `flows [{name, equation, units}]`, `auxes [{name, equation, lookup?}]`, `parameters [{name, value, units}]`, `lookups [{name, points}]`. Equations use XMILE syntax: `+ - * / ^`, `IF c THEN a ELSE b`, `MIN`, `MAX`, `EXP`, `LN`, `STEP`, `RAMP`, `PULSE`, `DELAY1`, `DELAY3`, `DELAYN`, `SMTH1`, `SMTH3`, `SMTHN`, `TIME`, and a lookup called by name.
2. `sd_validate {source: {format: "json", model}}` lists every problem with its path. Give every stock, flow and parameter `units`: a flow must be its stock's units per time unit, and mismatches are reported.
3. `sd_run {source, overrides?, outputs?, points?}` integrates and returns `times`, `series` and `final`. `overrides` changes parameters for one run.
4. Check the step: run again with `dt` halved. If a final value moves more than about 0.1 %, keep the smaller `dt`. As a rule, `dt` should be a quarter to a tenth of the shortest time constant (a delay time, a lifetime).
5. Files from other tools: `sd_convert {source: {format: "xmile", text}, to: "json"}` imports XMILE, and `to: "xmile"` exports.

## Known traps

- A loop of auxes and flows with no stock or delay in it is an algebraic loop and is refused. Put a stock or a `SMTH1` in the loop.
- `DELAY3(x, T)` conserves what flows through (material); `SMTH3(x, T)` is an expectation that adjusts (information). Both start in equilibrium with their input unless given a third argument.
- Euler is the default. Use `rk4` for smooth models (growth, diffusion, epidemics); keep Euler when the model has `IF`, `STEP` or `PULSE` switching often.

`reference.md` has worked examples that Torvel's tests run.
