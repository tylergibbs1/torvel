# Policies: decision points for reinforcement learning

A router with the rule `{"kind": "external", "to": [...]}` is a decision point. In ordinary runs and experiments it routes round-robin. Under `env_reset` / `env_step` the run stops each time an entity reaches it, and your policy picks the target. This is the Gym loop: `env_reset {seed, horizon}` returns the first observation; `env_step {envId, action}` sends the entity to `observation.options[action]` and returns the next observation, the `reward` (entities completed since the last observation) and `done`. The same seed and the same actions give the same episode, so a policy can be compared with another on identical arrivals.

The observation carries the clock (`timeSeconds`), the entity (`type`, `attributes`), the work in the system (`wip`), and per option its `load` (entities inside, a queue adding the station it feeds) and whether it `canAccept` now. Choosing an option that cannot accept is allowed: the entity waits in front of it, holding up the line behind it.

A fleet with `"dispatch": {"kind": "external"}` is a decision point too: `observation.kind` is `"dispatch"`, `decisionPoint` the fleet, and each option one vehicle with its `vehicle` number, `canAccept` (free now) and `travelSeconds` (empty drive to the pickup, `null` while busy). Choosing a busy vehicle hands it the request when it is free. In ordinary runs such a fleet sends the nearest idle vehicle. Observations from routers have `kind` `"route"`.

From a shell, `torvel env <projectDir>` (or `--sample <name>`) runs the same loop over JSON lines: write `{"op":"reset","seed":1}` and then one `{"op":"step","action":0}` per decision, and read one JSON reply per line. A training script can drive it through a pipe.

## Worked example: send each part to a free station

Arrivals every 1.2 minutes on average go to a fast station (1 minute per part) or a slow one (3 minutes). The slow station alone serves 20 an hour, so a policy that always picks it falls behind; picking a station that can accept keeps up with the 50 an hour that arrive. Played over 4 hours on seed 2, picking a station that can accept completes more than 40 parts an hour; always picking the slow one, fewer than 22. Torvel's tests run this example and both policies.

```json
{
  "example": "routing-policy-episode",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Two stations" } },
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
              "interarrival": { "kind": "exponential", "mean": 1.2, "unit": "min" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "q",
              "kind": "Queue",
              "name": "Buffer",
              "capacity": { "kind": "unbounded" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "pick",
              "kind": "Select Output",
              "name": "Pick station",
              "rule": { "kind": "external", "to": ["fast", "slow"] }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "fast",
              "kind": "Service",
              "name": "Fast",
              "capacity": 1,
              "processTime": { "kind": "uniform", "min": 0.8, "max": 1.2, "unit": "min" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "slow",
              "kind": "Service",
              "name": "Slow",
              "capacity": 1,
              "processTime": { "kind": "uniform", "min": 2.4, "max": 3.6, "unit": "min" }
            }
          },
          { "op": "add_object", "object": { "id": "out", "kind": "Sink", "name": "Done" } },
          { "op": "connect", "from": "src", "to": "q" },
          { "op": "connect", "from": "q", "to": "pick" },
          { "op": "connect", "from": "pick", "to": "fast" },
          { "op": "connect", "from": "pick", "to": "slow" },
          { "op": "connect", "from": "fast", "to": "out" },
          { "op": "connect", "from": "slow", "to": "out" }
        ]
      }
    },
    { "tool": "env_reset", "arguments": { "seed": 1, "horizon": { "value": 1, "unit": "h" } } },
    { "tool": "env_step", "arguments": { "envId": "$envId", "action": 0 } }
  ],
  "check": [
    { "path": "observation.decisionPoint", "equals": "pick" },
    { "path": "observation.options.0.objectId", "equals": "fast" },
    { "path": "info.step", "equals": 1 },
    { "path": "done", "equals": false }
  ]
}
```

A policy then loops: read `observation.options`, pick an index, call `env_step`, add up `reward`, stop at `done`. The reply at `done` has `info.throughputPerHour` for the episode. Compare policies on the same seeds, several of them: one episode is one replication.
