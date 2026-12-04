# Worked examples

Each block below is run by Torvel's tests exactly as written (`apps/mcp/test/skills.test.ts`).

## An epidemic, and a policy that slows it

An invented outbreak in a town of 1,000: one infected person, each infected person infects 0.3 people a day while susceptible people remain, and illness lasts 10 days. The model checks, then runs with the contact rate cut to 0.2.

Expected by hand: with the basic reproduction number R0 = 0.3 × 10 = 3, about 94 % of the town is infected by the end; with R0 = 2 the final size equation `S∞ = S0·exp(−R0·(N − S∞)/N)` gives about 80 %, and the epidemic is slower, so some are still ill on day 120.

```json
{
  "example": "sir-policy",
  "calls": [
    {
      "tool": "sd_validate",
      "arguments": {
        "source": {
          "format": "json",
          "model": {
            "name": "Outbreak",
            "time": { "start": 0, "stop": 120, "dt": 0.25, "units": "day" },
            "method": "rk4",
            "stocks": [
              {
                "name": "Susceptible",
                "initial": "N - 1",
                "outflows": ["infection"],
                "units": "people"
              },
              {
                "name": "Infected",
                "initial": 1,
                "inflows": ["infection"],
                "outflows": ["recovery"],
                "units": "people"
              },
              { "name": "Recovered", "initial": 0, "inflows": ["recovery"], "units": "people" }
            ],
            "flows": [
              {
                "name": "infection",
                "equation": "contact_rate * Susceptible * Infected / N",
                "units": "people/day"
              },
              { "name": "recovery", "equation": "Infected / duration", "units": "people/day" }
            ],
            "parameters": [
              { "name": "N", "value": 1000, "units": "people" },
              { "name": "contact_rate", "value": 0.3, "units": "1/day" },
              { "name": "duration", "value": 10, "units": "day" }
            ]
          }
        }
      }
    },
    {
      "tool": "sd_run",
      "arguments": {
        "source": {
          "format": "json",
          "model": {
            "name": "Outbreak",
            "time": { "start": 0, "stop": 120, "dt": 0.25, "units": "day" },
            "method": "rk4",
            "stocks": [
              {
                "name": "Susceptible",
                "initial": "N - 1",
                "outflows": ["infection"],
                "units": "people"
              },
              {
                "name": "Infected",
                "initial": 1,
                "inflows": ["infection"],
                "outflows": ["recovery"],
                "units": "people"
              },
              { "name": "Recovered", "initial": 0, "inflows": ["recovery"], "units": "people" }
            ],
            "flows": [
              {
                "name": "infection",
                "equation": "contact_rate * Susceptible * Infected / N",
                "units": "people/day"
              },
              { "name": "recovery", "equation": "Infected / duration", "units": "people/day" }
            ],
            "parameters": [
              { "name": "N", "value": 1000, "units": "people" },
              { "name": "contact_rate", "value": 0.3, "units": "1/day" },
              { "name": "duration", "value": 10, "units": "day" }
            ]
          }
        },
        "overrides": { "contact_rate": 0.2 },
        "outputs": ["Recovered", "Infected"],
        "points": 13
      }
    }
  ],
  "check": [
    { "path": "steps", "equals": 480 },
    { "path": "final.Recovered", "min": 760, "max": 772 },
    { "path": "final.Infected", "min": 10, "max": 25 }
  ]
}
```

Halving `dt` to 0.125 for the baseline moves `final.Recovered` by less than 1e-6 people (939.588), so `dt` 0.25 is small enough here.

## Importing an XMILE file

`sd_convert` reads XMILE text (stocks, flows, auxes and graphical functions) and returns the model as JSON, ready for `sd_validate` and `sd_run`.

```json
{
  "example": "xmile-import",
  "calls": [
    {
      "tool": "sd_convert",
      "arguments": {
        "to": "json",
        "source": {
          "format": "xmile",
          "text": "<xmile version=\"1.0\" xmlns=\"http://docs.oasis-open.org/xmile/ns/XMILE/v1.0\"><header><vendor>example</vendor><product version=\"1\">example</product></header><sim_specs method=\"Euler\" time_units=\"weeks\"><start>0</start><stop>10</stop><dt>1</dt></sim_specs><model><variables><stock name=\"Parts on hand\"><eqn>40</eqn><outflow>use</outflow><units>parts</units></stock><flow name=\"use\"><eqn>4</eqn><units>parts/week</units></flow></variables></model></xmile>"
        }
      }
    }
  ],
  "check": [
    { "path": "result.model.stocks.0.name", "equals": "Parts_on_hand" },
    { "path": "result.model.time.units", "equals": "weeks" }
  ]
}
```

## The same epidemic with individual people

An invented outbreak among 200 people who meet at random: each infected person contacts a random other person at rate 0.3 a day (a susceptible contact becomes infected) and recovers at rate 0.1 a day. The deterministic model predicts that about 94 % are infected in the end (R0 = 3); individual runs scatter around that, so run several seeds and read the mean.

```json
{
  "example": "sir-agents",
  "calls": [
    {
      "tool": "abm_run",
      "arguments": {
        "replications": 5,
        "model": {
          "name": "Outbreak",
          "time": { "units": "day", "stop": 100, "sampleEvery": 10 },
          "agentTypes": [
            {
              "name": "person",
              "states": ["S", "I", "R"],
              "initial": "S",
              "transitions": [
                { "from": "S", "to": "I", "trigger": { "kind": "message", "message": "infect" } },
                {
                  "from": "I",
                  "trigger": { "kind": "rate", "rate": 0.3 },
                  "actions": [{ "kind": "send", "message": "infect", "to": "randomAgent" }]
                },
                { "from": "I", "to": "R", "trigger": { "kind": "rate", "rate": 0.1 } }
              ]
            }
          ],
          "populations": [
            { "type": "person", "count": 195 },
            { "type": "person", "count": 5, "state": "I" }
          ]
        }
      }
    }
  ],
  "check": [
    { "path": "mean.person.R", "min": 175, "max": 196 },
    { "path": "first.times.10", "equals": 100 }
  ]
}
```

## Demand from a system dynamics model drives the production line

The sample production line's raw parts normally arrive on their own schedule. Here demand is a system dynamics parameter of 10 parts an hour, held for the whole 168 h run, so the line should see about 10 × 168 = 1680 arrivals. A Poisson count's standard deviation is its square root, about 41, so one run lands within ±160 of that almost always.

```json
{
  "example": "sd-drives-line",
  "calls": [
    { "tool": "sample_open", "arguments": { "name": "production-line" } },
    {
      "tool": "hybrid_run",
      "arguments": {
        "model": {
          "sd": {
            "time": { "start": 0, "stop": 168, "dt": 1, "units": "hour" },
            "parameters": [{ "name": "demand", "value": 10 }]
          },
          "couplings": [{ "kind": "arrivals", "source": "src_raw", "rate": "demand" }]
        }
      }
    }
  ],
  "check": [{ "path": "runs.0.driven.src_raw", "min": 1520, "max": 1840 }]
}
```

## Warnings

Read each run's `warnings`. An `openLoop` means part of the process stayed blocked in a loop until the end: it was not stopped as a deadlock only because a `capacity` coupling could have resized it, and never did. Its `message` names the loop, when it was first blocked and what could have resized it; give the loop an exit or more room, or let the coupled variable grow in time.

## The project's own dynamics

A project keeps its SD and agent parts in `dynamics.json`, next to `project.json`. `dynamics_get` reads them with their couplings, diagram positions and issues; `dynamics_apply` changes them as one undo step (`set_sd`, `set_abm`, `{op: "sd", edit}` and `{op: "abm", edit}` for one variable, lookup, agent type or population, `set_couplings`, `move_node`). The Dynamics tab edits the same document, so the user sees every change at once. `hybrid_validate` and `hybrid_run` without a `model` use the stored one. The demand-line sample ships with one: ordering demand that falls as the backlog queue grows.

```json
{
  "example": "stored-dynamics",
  "calls": [
    { "tool": "sample_open", "arguments": { "name": "demand-line" } },
    { "tool": "hybrid_validate", "arguments": {} },
    { "tool": "hybrid_run", "arguments": {} }
  ],
  "check": [{ "path": "runs.0.driven.src_orders", "min": 1, "max": 1000 }]
}
```
