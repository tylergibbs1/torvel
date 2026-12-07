# Modelling reference: worked examples

Each example is a list of tool calls with the result it must produce. Torvel's tests run every example in this file, so the calls and numbers here are current. In arguments, `"$revision"` stands for the `revision` from the previous reply and `"$runId"` for the `runId` of the last run. A check path walks the reply; a step such as `id=drill` picks the list item with that id.

## Build a single-station line and check it by hand

Parts arrive every 2 minutes on average (exponential), wait in a buffer and are drilled one at a time in 1.5 minutes on average (lognormal, sd 0.3 min).

By hand: 30 parts an hour arrive, so throughput should be about 30 per hour. Drill utilization is 30 × 1.5 ÷ 60 = 0.75. The run below measures 7 h (8 h horizon minus 1 h warm-up) over 5 replications.

```json
{
  "example": "build-a-line",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Drill line" } },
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
              "interarrival": { "kind": "exponential", "mean": 2, "unit": "min" }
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
              "id": "drill",
              "kind": "Service",
              "name": "Drill",
              "capacity": 1,
              "processTime": { "kind": "lognormal", "mean": 1.5, "sd": 0.3, "unit": "min" }
            }
          },
          { "op": "add_object", "object": { "id": "out", "kind": "Sink", "name": "Done" } },
          { "op": "connect", "from": "src", "to": "q" },
          { "op": "connect", "from": "q", "to": "drill" },
          { "op": "connect", "from": "drill", "to": "out" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 5,
        "seed": 1,
        "horizon": { "value": 8, "unit": "h" },
        "warmup": { "value": 1, "unit": "h" }
      }
    },
    { "tool": "results_get", "arguments": { "runId": "$runId" } }
  ],
  "check": [
    { "path": "system.throughputPerHour.mean", "min": 26, "max": 34 },
    { "path": "objects.id=drill.metrics.utilizationCalendar.mean", "min": 0.68, "max": 0.82 }
  ]
}
```

## An edit that does not move the KPI

The line above is limited by arrivals, so a second drill cannot raise throughput. Stating the expectation makes the miss an error result instead of a quiet success; the run is still stored.

```json
{
  "example": "edit-that-does-not-help",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Drill line" } },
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
              "interarrival": { "kind": "exponential", "mean": 2, "unit": "min" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "drill",
              "kind": "Service",
              "name": "Drill",
              "capacity": 2,
              "processTime": { "kind": "lognormal", "mean": 1.5, "sd": 0.3, "unit": "min" }
            }
          },
          { "op": "add_object", "object": { "id": "out", "kind": "Sink", "name": "Done" } },
          { "op": "connect", "from": "src", "to": "drill" },
          { "op": "connect", "from": "drill", "to": "out" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "expectError": true,
      "arguments": {
        "wait": true,
        "replications": 5,
        "seed": 1,
        "horizon": { "value": 8, "unit": "h" },
        "warmup": { "value": 1, "unit": "h" },
        "expect": [{ "metric": { "scope": "system", "metric": "throughputPerHour" }, "min": 40 }]
      }
    }
  ],
  "check": [{ "path": "expectation.ok", "equals": false }]
}
```

## An edit that breaks the model is flagged

Disconnecting the station from the exit leaves its output unconnected. The reply is an error result, but `applied` is true: the edit is in the model and must be fixed forward, not re-sent.

```json
{
  "example": "flagged-edit",
  "calls": [
    { "tool": "sample_open", "arguments": { "name": "production-line" } },
    { "tool": "model_inspect", "arguments": {} },
    {
      "tool": "model_apply",
      "expectError": true,
      "arguments": {
        "expectedRevision": "$revision",
        "ops": [{ "op": "disconnect", "from": "proc_inspection", "to": "router_quality" }]
      }
    }
  ],
  "check": [
    { "path": "applied", "equals": true },
    { "path": "newIssues.objectId=proc_inspection.object", "equals": "Inspection" }
  ]
}
```

## Seeing the view without a window

In a session of its own (no Torvel window connected) there is nothing to draw, so `view_capture` fails with `no_view`. The message carries a text view of the model in its place, and `next` names the tools that read the same things. Connected to the app (`torvel mcp --connect`), the same call returns an image block of the tab the user has open (Process, Layout, 3D, Experiments or Results) at their camera, selection and run time, and a caption with the tab, camera, selection and the objects in the picture, by name. `focus: {kind: "objects", ids}` frames objects; `{kind: "region", x, y, width, height}` crops, in fractions of the view. The picture shows what is drawn, not the numbers behind it: read values with `model_get_object` or `results_get`.

```json
{
  "example": "view-without-window",
  "calls": [
    { "tool": "sample_open", "arguments": { "name": "production-line" } },
    {
      "tool": "view_capture",
      "expectError": true,
      "arguments": { "maxWidth": 800, "focus": { "kind": "objects", "ids": ["proc_cutting"] } }
    }
  ],
  "check": [{ "path": "code", "equals": "no_view" }, { "path": "retry", "equals": "ask_user" }]
}
```

## Reading one edit op's or object kind's fields

`catalog_list {"name":"model_apply"}` names the ops, one line each. Add `"op"` for one op's fields; an op that takes an object (`add_object`) also lists every object kind, one line each, and adding `"kind"` (a display label works too) gives that kind's fields. Neither entry grows with the number of kinds beyond one line per kind. `{"kind": ...}` alone works as well.

```json
{
  "example": "op-and-kind-fields",
  "calls": [
    { "tool": "catalog_list", "arguments": { "name": "model_apply", "op": "set_markup" } },
    { "tool": "catalog_list", "arguments": { "name": "model_apply", "op": "add_object" } },
    {
      "tool": "catalog_list",
      "arguments": { "name": "model_apply", "op": "add_object", "kind": "Fleet Transport" }
    }
  ],
  "check": [
    { "path": "kind", "equals": "fleetTransport" },
    { "path": "inputSchema.properties.kind.const", "equals": "fleetTransport" }
  ]
}
```

## Hold an operator across two steps

A fitter sets a part up (1 min), then watches it run (0.5 min), and only then takes the next part. A Service would free the fitter after its own step, so the fitter is taken with a Seize and handed back with a Release after both delays. Parts arrive exactly every 2 minutes.

By hand: the fitter works 1.5 of every 2 minutes, so utilization is 0.75, and throughput is 30 per hour.

More on Seize: `resourceSets` are alternatives in order of preference (`[[A], [B]]` takes A, or B when A is busy); one set with several pools takes them all at once. `priority` ranks its requests by a number attribute. `preemption` on the Seize whose units may be taken says what the holder does when a higher-ranked request needs them: `wait` (stop, then resume with the time left), `seizeAnyOther` (give back, take any set) or `terminate` (leave, counted as scrapped). A Release with `{"kind": "pools", "pools": [...]}` gives back only those pools; an entity leaving the system gives back everything.

```json
{
  "example": "seize-across-steps",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Fitting" } },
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
              "interarrival": { "kind": "constant", "value": 2, "unit": "min" }
            }
          },
          {
            "op": "add_object",
            "object": { "id": "fitter", "kind": "ResourcePool", "name": "Fitter", "capacity": 1 }
          },
          {
            "op": "add_object",
            "object": {
              "id": "take",
              "kind": "Seize",
              "name": "Take fitter",
              "resourceSets": [[{ "pool": "fitter", "quantity": 1 }]]
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "setup",
              "kind": "Delay",
              "name": "Set up",
              "duration": { "kind": "constant", "value": 1, "unit": "min" },
              "capacity": { "kind": "unbounded" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "watch",
              "kind": "Delay",
              "name": "Watch run",
              "duration": { "kind": "constant", "value": 0.5, "unit": "min" },
              "capacity": { "kind": "unbounded" }
            }
          },
          {
            "op": "add_object",
            "object": { "id": "give", "kind": "Release", "name": "Free fitter" }
          },
          { "op": "add_object", "object": { "id": "out", "kind": "Sink", "name": "Done" } },
          { "op": "connect", "from": "src", "to": "take" },
          { "op": "connect", "from": "take", "to": "setup" },
          { "op": "connect", "from": "setup", "to": "watch" },
          { "op": "connect", "from": "watch", "to": "give" },
          { "op": "connect", "from": "give", "to": "out" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 2,
        "seed": 1,
        "horizon": { "value": 8, "unit": "h" },
        "warmup": { "value": 1, "unit": "h" }
      }
    },
    { "tool": "results_get", "arguments": { "runId": "$runId" } }
  ],
  "check": [
    { "path": "system.throughputPerHour.mean", "min": 29.5, "max": 30.5 },
    { "path": "objects.id=fitter.metrics.utilizationCalendar.mean", "min": 0.74, "max": 0.76 }
  ]
}
```

## A shift with a break

The press works an 8 h shift with a lunch break from 4 h to 5 h. Parts keep arriving every 2 minutes and wait; the press takes 1.5 minutes each. A schedule is added with `set_schedule` and named in the press's `schedule`. Breaks and `exceptions` (dated closures, in model time from the start of the run) stop new work; a shift's `capacity` limits how many units of a pool on that schedule are on duty.

By hand: 240 parts arrive in 8 h, needing 360 minutes of pressing. The 30 that queue during the break are cleared at 1/1.5 − 1/2 = 1/6 part per minute, which takes the 3 h left, so the press is busy 360 of 480 minutes (utilization 0.75) and finishes about 239 parts (just under 30 per hour).

```json
{
  "example": "shift-with-break",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Press shift" } },
    {
      "tool": "model_apply",
      "arguments": {
        "expectedRevision": "$revision",
        "ops": [
          { "op": "add_entity_type", "entityType": { "id": "part", "name": "Part" } },
          {
            "op": "set_schedule",
            "schedule": {
              "id": "day",
              "name": "Day shift",
              "cycle": { "value": 8, "unit": "h" },
              "shifts": [
                { "start": { "value": 0, "unit": "h" }, "end": { "value": 8, "unit": "h" } }
              ],
              "breaks": [
                { "start": { "value": 4, "unit": "h" }, "end": { "value": 5, "unit": "h" } }
              ]
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "src",
              "kind": "Source",
              "name": "Arrivals",
              "entityType": "part",
              "interarrival": { "kind": "constant", "value": 2, "unit": "min" }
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
              "id": "press",
              "kind": "Service",
              "name": "Press",
              "processTime": { "kind": "constant", "value": 1.5, "unit": "min" },
              "schedule": "day"
            }
          },
          { "op": "add_object", "object": { "id": "out", "kind": "Sink", "name": "Done" } },
          { "op": "connect", "from": "src", "to": "q" },
          { "op": "connect", "from": "q", "to": "press" },
          { "op": "connect", "from": "press", "to": "out" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 2,
        "seed": 1,
        "horizon": { "value": 8, "unit": "h" }
      }
    },
    { "tool": "results_get", "arguments": { "runId": "$runId" } }
  ],
  "check": [
    { "path": "system.throughputPerHour.mean", "min": 29.5, "max": 30 },
    { "path": "objects.id=press.metrics.utilizationCalendar.mean", "min": 0.74, "max": 0.76 }
  ]
}
```

## Assemble a kit from parts

A cart is one frame and four wheels. Frames arrive every 4 minutes and wheels every minute; an Assemble collects one of each line of its bill of materials (`parts`), then a fitter works on the cart for 2 minutes. Assembling itself takes no time, so the work is a Service after it.

By hand: one full set every 4 minutes, so 15 carts per hour, and the fitter is busy 2 of every 4 minutes (utilization 0.5).

More on joining and parting: a `Match` pairs two entity types (optionally on an equal `key` attribute) and sends both on; an `Unbatch` takes a batch or an assembly back apart into its members, each with its own creation time. A `Gate` holds entities back until it opens: on a schedule (`{"kind": "schedule", "schedule": "day"}`) or `count` per `interval` (`{"kind": "takt", ...}`).

```json
{
  "example": "assemble-kit",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Carts" } },
    {
      "tool": "model_apply",
      "arguments": {
        "expectedRevision": "$revision",
        "ops": [
          { "op": "add_entity_type", "entityType": { "id": "frame", "name": "Frame" } },
          { "op": "add_entity_type", "entityType": { "id": "wheel", "name": "Wheel" } },
          { "op": "add_entity_type", "entityType": { "id": "cart", "name": "Cart" } },
          {
            "op": "add_object",
            "object": {
              "id": "frames",
              "kind": "Source",
              "name": "Frames",
              "entityType": "frame",
              "interarrival": { "kind": "constant", "value": 4, "unit": "min" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "wheels",
              "kind": "Source",
              "name": "Wheels",
              "entityType": "wheel",
              "interarrival": { "kind": "constant", "value": 1, "unit": "min" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "kit",
              "kind": "Assemble",
              "name": "Kit",
              "parts": [
                { "entityType": "frame", "quantity": 1 },
                { "entityType": "wheel", "quantity": 4 }
              ],
              "outputEntityType": "cart"
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "fit",
              "kind": "Service",
              "name": "Fit",
              "processTime": { "kind": "constant", "value": 2, "unit": "min" }
            }
          },
          { "op": "add_object", "object": { "id": "out", "kind": "Sink", "name": "Done" } },
          { "op": "connect", "from": "frames", "to": "kit" },
          { "op": "connect", "from": "wheels", "to": "kit" },
          { "op": "connect", "from": "kit", "to": "fit" },
          { "op": "connect", "from": "fit", "to": "out" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 2,
        "seed": 1,
        "horizon": { "value": 8, "unit": "h" },
        "warmup": { "value": 1, "unit": "h" }
      }
    },
    { "tool": "results_get", "arguments": { "runId": "$runId" } }
  ],
  "check": [
    { "path": "system.throughputPerHour.mean", "min": 14.5, "max": 15.5 },
    { "path": "objects.id=fit.metrics.utilizationCalendar.mean", "min": 0.49, "max": 0.51 }
  ]
}
```

## Callers who hang up

Callers ring every minute and one agent takes 2 minutes per call, so the line can never keep up. A caller who has waited 3 minutes hangs up: the queue's `timeout` of kind `leave`. With `{"kind": "divert", "after": ..., "to": "<id>"}` instead, they move to that object, which must also be connected from the queue.

By hand: the agent takes a call every 2 minutes, the oldest waiting. Each one has waited 2 minutes, so the caller behind it reaches 3 minutes first and hangs up. Half get through: 30 calls an hour answered, 30 an hour timed out, about 210 in the 7 hours after warm-up.

```json
{
  "example": "queue-timeout",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Help line" } },
    {
      "tool": "model_apply",
      "arguments": {
        "expectedRevision": "$revision",
        "ops": [
          { "op": "add_entity_type", "entityType": { "id": "call", "name": "Call" } },
          {
            "op": "add_object",
            "object": {
              "id": "calls",
              "kind": "Source",
              "name": "Calls",
              "entityType": "call",
              "interarrival": { "kind": "constant", "value": 1, "unit": "min" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "hold",
              "kind": "Queue",
              "name": "On hold",
              "capacity": { "kind": "unbounded" },
              "timeout": {
                "kind": "leave",
                "after": { "kind": "constant", "value": 3, "unit": "min" }
              }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "agent",
              "kind": "Service",
              "name": "Agent",
              "processTime": { "kind": "constant", "value": 2, "unit": "min" }
            }
          },
          { "op": "add_object", "object": { "id": "done", "kind": "Sink", "name": "Done" } },
          { "op": "connect", "from": "calls", "to": "hold" },
          { "op": "connect", "from": "hold", "to": "agent" },
          { "op": "connect", "from": "agent", "to": "done" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 2,
        "seed": 1,
        "horizon": { "value": 8, "unit": "h" },
        "warmup": { "value": 1, "unit": "h" }
      }
    },
    { "tool": "results_get", "arguments": { "runId": "$runId" } }
  ],
  "check": [
    { "path": "system.throughputPerHour.mean", "min": 29.5, "max": 30.5 },
    { "path": "objects.id=hold.metrics.timedOut.mean", "min": 205, "max": 215 }
  ]
}
```

## Time a stretch of the line

A `Measure start` stamps each entity as it passes; a `Measure end` that names it in `starts` records the time since, as the object metric `measuredMean` (seconds). Parts arrive every 4 minutes and wait for a 3-minute station between the two, so none ever queues.

By hand: every part takes exactly 3 minutes from start to end, `measuredMean` 180 s.

To choose a branch by attribute, an `Assign` sets values (`"assign": [{"attribute": "size", "value": {"kind": "fixed", "value": 3}}]`) and a router's `condition` rule sends each entity to the first case that holds: `{"kind": "condition", "cases": [{"when": {"attribute": "size", "op": ">=", "value": 2}, "to": "big"}], "default": "small"}`.

```json
{
  "example": "measure-flow-time",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Timed stretch" } },
    {
      "tool": "model_apply",
      "arguments": {
        "expectedRevision": "$revision",
        "ops": [
          { "op": "add_entity_type", "entityType": { "id": "part", "name": "Part" } },
          {
            "op": "add_object",
            "object": {
              "id": "parts",
              "kind": "Source",
              "name": "Parts",
              "entityType": "part",
              "interarrival": { "kind": "constant", "value": 4, "unit": "min" }
            }
          },
          {
            "op": "add_object",
            "object": { "id": "mark", "kind": "Measure start", "name": "Mark" }
          },
          {
            "op": "add_object",
            "object": {
              "id": "station",
              "kind": "Service",
              "name": "Station",
              "processTime": { "kind": "constant", "value": 3, "unit": "min" }
            }
          },
          {
            "op": "add_object",
            "object": { "id": "tally", "kind": "Measure end", "name": "Tally", "starts": ["mark"] }
          },
          { "op": "add_object", "object": { "id": "done", "kind": "Sink", "name": "Done" } },
          { "op": "connect", "from": "parts", "to": "mark" },
          { "op": "connect", "from": "mark", "to": "station" },
          { "op": "connect", "from": "station", "to": "tally" },
          { "op": "connect", "from": "tally", "to": "done" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 2,
        "seed": 1,
        "horizon": { "value": 8, "unit": "h" },
        "warmup": { "value": 1, "unit": "h" }
      }
    },
    { "tool": "results_get", "arguments": { "runId": "$runId" } }
  ],
  "check": [{ "path": "objects.id=tally.metrics.measuredMean.mean", "min": 179.9, "max": 180.1 }]
}
```

## An operator who walks to the work

A pool's `movement` makes its units walk at `speed` from `home` to each Service or Seize that takes them, along the layout's networks (around walls, straight across the floor, where no network joins the two); `return` says whether they walk back home after each job (`"home"`, the default) or wait where they worked (`"stay"`). Home and every taker need a placement. While a unit walks it counts as in use; the taker waits for it in the waiting-for-resources state. The pool's `travelShare` is the share of its unit time spent walking. A Seize may let walking units be preempted once they are there: they walk straight on to the preempting Seize.

Here the operator's home is 60 m from the station and walks 1 m/s. Parts arrive every 10 minutes and take 2 minutes.

By hand: per part the operator walks 60 s there, works 120 s, walks 60 s back: in use 240 of every 600 s (utilization 0.4), walking 120 (`travelShare` 0.2).

```json
{
  "example": "walking-operator",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Walking operator" } },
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
              "interarrival": { "kind": "constant", "value": 10, "unit": "min" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "op",
              "kind": "ResourcePool",
              "name": "Operator",
              "capacity": 1,
              "movement": { "home": "op", "speed": { "value": 1, "unit": "m/s" } }
            },
            "placement": { "x": 0, "y": 0, "size": { "width": 1, "depth": 1, "height": 2 } }
          },
          {
            "op": "add_object",
            "object": {
              "id": "station",
              "kind": "Service",
              "name": "Station",
              "processTime": { "kind": "constant", "value": 2, "unit": "min" },
              "resources": [{ "pool": "op", "quantity": 1 }]
            },
            "placement": { "x": 60, "y": 0, "size": { "width": 2, "depth": 2, "height": 1 } }
          },
          { "op": "add_object", "object": { "id": "out", "kind": "Sink", "name": "Done" } },
          { "op": "connect", "from": "src", "to": "station" },
          { "op": "connect", "from": "station", "to": "out" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 2,
        "seed": 1,
        "horizon": { "value": 8, "unit": "h" },
        "warmup": { "value": 1, "unit": "h" }
      }
    },
    { "tool": "results_get", "arguments": { "runId": "$runId" } }
  ],
  "check": [
    { "path": "objects.id=op.metrics.utilizationCalendar.mean", "min": 0.39, "max": 0.41 },
    { "path": "objects.id=op.metrics.travelShare.mean", "min": 0.19, "max": 0.21 }
  ]
}
```

## Arrivals from a rate table, times from a lookup

Orders come at 30 an hour for the first 4 hours of each 8 h day and 90 an hour for the rest, so 60 an hour on average. A table holds the rates; a Table source (`tableSource`) reads it as a nonhomogeneous Poisson process. Half the orders are small (0.4 min to pack) and half large (0.6 min): an Assign draws the size and the packing time is an expression that looks the size up in a second table. Plan: throughput 60 per hour, utilization 60 × 0.5 min ÷ 60 = 0.5. Small tables go in with `set_table`; a CSV file goes in with `data_import_table` (try `dryRun: true` first). Expressions are written in the language in `docs/expressions.md`: `lookup("table", "key column", key, "value column")`, attributes by name, durations with units.

```json
{
  "example": "rate-table-and-lookup",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Packing" } },
    {
      "tool": "model_apply",
      "arguments": {
        "expectedRevision": "$revision",
        "ops": [
          {
            "op": "add_entity_type",
            "entityType": {
              "id": "order",
              "name": "Order",
              "attributes": { "size": { "type": "string", "default": "small" } }
            }
          },
          {
            "op": "set_table",
            "table": {
              "id": "rates",
              "name": "Order rates",
              "columns": [
                { "name": "from", "type": "duration", "unit": "h" },
                { "name": "per_hour", "type": "number" }
              ],
              "rows": [[0, 30], [4, 90]]
            }
          },
          {
            "op": "set_table",
            "table": {
              "id": "pack_times",
              "name": "Packing times",
              "columns": [
                { "name": "size", "type": "enum", "values": ["small", "large"] },
                { "name": "minutes", "type": "duration", "unit": "min" }
              ],
              "rows": [["small", 0.4], ["large", 0.6]]
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "orders",
              "kind": "Table source",
              "name": "Orders",
              "entityType": "order",
              "arrivals": {
                "kind": "rate",
                "table": "rates",
                "from": "from",
                "rate": "per_hour",
                "per": "h",
                "repeat": { "value": 8, "unit": "h" }
              }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "size",
              "kind": "Assign",
              "name": "Size",
              "assign": [
                {
                  "attribute": "size",
                  "value": {
                    "kind": "choice",
                    "options": [
                      { "value": "small", "weight": 1 },
                      { "value": "large", "weight": 1 }
                    ]
                  }
                }
              ]
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "q",
              "kind": "Queue",
              "name": "Queue",
              "capacity": { "kind": "unbounded" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "pack",
              "kind": "Service",
              "name": "Pack",
              "processTime": {
                "kind": "expression",
                "expr": "lookup(\"pack_times\", \"size\", size, \"minutes\")",
                "unit": "min"
              }
            }
          },
          { "op": "add_object", "object": { "id": "out", "kind": "Sink", "name": "Shipped" } },
          { "op": "connect", "from": "orders", "to": "size" },
          { "op": "connect", "from": "size", "to": "q" },
          { "op": "connect", "from": "q", "to": "pack" },
          { "op": "connect", "from": "pack", "to": "out" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 5,
        "seed": 1,
        "horizon": { "value": 40, "unit": "h" }
      }
    },
    { "tool": "results_get", "arguments": { "runId": "$runId" } }
  ],
  "check": [
    { "path": "system.throughputPerHour.mean", "min": 57, "max": 63 },
    { "path": "objects.id=pack.metrics.utilizationCalendar.mean", "min": 0.47, "max": 0.53 }
  ]
}
```

To pick a distribution for measured times instead, put them in a table and call `data_fit_distribution {table, column}`: it fits exponential, lognormal, Erlang and uniform by maximum likelihood and ranks them by the Kolmogorov-Smirnov statistic (Law, ch. 6). Set the winner with `set_parameter`.

## Up a lift to a mezzanine

Floors, aisles, walls and areas are layout markup, set with `model_apply` op `set_markup` (`remove_markup {kind, id}` takes one away). A `level` is a floor at an `elevation`; leave `level` out for the ground floor. A `network` has nodes and segments: a `path` segment runs through its `via` corners (one way with `"direction": "forward"`, slower with `speedLimit`), a `lift` joins nodes on two levels at its own `speed`. Walking units and Move To with `travel: {"kind": "network", "speed"}` take the shortest route; equal routes go to the one turning to the smaller x, then y. Objects on two levels need a lift or a ramp between them (`no_route` otherwise).

Here the operator's home is on the ground floor and the station on a mezzanine 4 m up: 10 m to the lift, 4 m up at 0.5 m/s, 6 m across.

By hand: each way is 10 + 8 + 6 = 24 s. Per part the operator is in use 24 + 120 + 24 = 168 of every 600 s (utilization 0.28) and walks 48 (`travelShare` 0.08).

```json
{
  "example": "lift-to-mezzanine",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Mezzanine" } },
    {
      "tool": "model_apply",
      "arguments": {
        "expectedRevision": "$revision",
        "ops": [
          {
            "op": "set_markup",
            "item": {
              "kind": "level",
              "level": { "id": "mezz", "name": "Mezzanine", "elevation": 4 }
            }
          },
          {
            "op": "set_markup",
            "item": {
              "kind": "network",
              "network": {
                "id": "floors",
                "name": "Floors",
                "nodes": [
                  { "id": "home", "x": 0, "y": 0 },
                  { "id": "lift_low", "x": 10, "y": 0 },
                  { "id": "lift_high", "x": 10, "y": 0, "level": "mezz" },
                  { "id": "bench", "x": 10, "y": 6, "level": "mezz" }
                ],
                "segments": [
                  { "id": "aisle", "kind": "path", "from": "home", "to": "lift_low" },
                  {
                    "id": "lift",
                    "kind": "lift",
                    "from": "lift_low",
                    "to": "lift_high",
                    "speed": { "value": 0.5, "unit": "m/s" }
                  },
                  { "id": "gallery", "kind": "path", "from": "lift_high", "to": "bench" }
                ]
              }
            }
          },
          { "op": "add_entity_type", "entityType": { "id": "part", "name": "Part" } },
          {
            "op": "add_object",
            "object": {
              "id": "src",
              "kind": "Source",
              "name": "Arrivals",
              "entityType": "part",
              "interarrival": { "kind": "constant", "value": 10, "unit": "min" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "op",
              "kind": "ResourcePool",
              "name": "Operator",
              "capacity": 1,
              "movement": { "home": "op", "speed": { "value": 1, "unit": "m/s" } }
            },
            "placement": { "x": 0, "y": 0, "size": { "width": 1, "depth": 1, "height": 2 } }
          },
          {
            "op": "add_object",
            "object": {
              "id": "station",
              "kind": "Service",
              "name": "Packing",
              "processTime": { "kind": "constant", "value": 2, "unit": "min" },
              "resources": [{ "pool": "op", "quantity": 1 }]
            },
            "placement": {
              "x": 10,
              "y": 6,
              "level": "mezz",
              "size": { "width": 2, "depth": 2, "height": 1 }
            }
          },
          { "op": "add_object", "object": { "id": "out", "kind": "Sink", "name": "Done" } },
          { "op": "connect", "from": "src", "to": "station" },
          { "op": "connect", "from": "station", "to": "out" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 2,
        "seed": 1,
        "horizon": { "value": 8, "unit": "h" },
        "warmup": { "value": 1, "unit": "h" }
      }
    },
    { "tool": "results_get", "arguments": { "runId": "$runId" } }
  ],
  "check": [
    { "path": "objects.id=op.metrics.utilizationCalendar.mean", "min": 0.279, "max": 0.281 },
    { "path": "objects.id=op.metrics.travelShare.mean", "min": 0.079, "max": 0.081 }
  ]
}
```

## A belt that feeds a right-angle transfer

A `conveyor` is a belt: `length` (or `"drawn"` to take it from the belt drawn in the layout), `speed`, and the `itemLength` and `gap` that set how close items ride. It accumulates by default: a stopped item holds only the items that reach it, one item length plus gap apart. `belt: {"kind": "nonAccumulating"}` keeps every item's spacing, so a blocked front stops the whole belt. `belt.stations` stop an item at a `position` for a `time` (on an accumulating belt `stop: "belt"` halts everything behind instead). A belt or a `transfer` with several inputs merges them by `merge` (`firstCome`, or `priority` with an `order`); with several outputs it needs a `divert` (`roundRobin`, `condition` on the item, or `destination` read from a text attribute). A `transfer` holds one item: `passTime` for an input and output pair listed in `straight`, `turnTime` otherwise; a `turntable` also turns back empty.

Belts are drawn with `model_apply` op `set_markup` kind `belt`: a `start`, a `heading` in degrees and `pieces`, straights by `length` and curves by `radius` and `angle`. The drawn length is the straights plus radius × angle in radians, so redrawing a belt changes its length and the model hash.

Here a 3 m straight and a quarter turn of radius 1 m (4.571 m) run at 0.5 m/s into a right-angle transfer that turns each case in 4 s, with a case offered every second.

By hand: the belt fills and the transfer sets the pace, one case every 4 s. The first leaves at 9.142 + 4 = 13.142 s and one more every 4 s after, so 750 leave in the 50 min after the warm-up: 900 an hour, 3600 / 4, however long the belt. The belt holds floor(4.571 / 0.6) + 1 = 8 cases (item 0.5 m plus gap 0.1 m), and stays full.

```json
{
  "example": "belt-into-transfer",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Case line" } },
    {
      "tool": "model_apply",
      "arguments": {
        "expectedRevision": "$revision",
        "ops": [
          {
            "op": "set_markup",
            "item": {
              "kind": "belt",
              "belt": {
                "id": "infeed",
                "start": { "x": 0, "y": 0 },
                "pieces": [
                  { "kind": "straight", "length": 3 },
                  { "kind": "curve", "radius": 1, "angle": 90 }
                ]
              }
            }
          },
          { "op": "add_entity_type", "entityType": { "id": "case", "name": "Case" } },
          {
            "op": "add_object",
            "object": {
              "id": "src",
              "kind": "Source",
              "name": "Cases",
              "entityType": "case",
              "interarrival": { "kind": "constant", "value": 1, "unit": "s" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "infeed",
              "kind": "Conveyor",
              "name": "Infeed",
              "length": "drawn",
              "speed": { "value": 0.5, "unit": "m/s" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "turn",
              "kind": "Transfer",
              "name": "Right angle",
              "device": "rightAngle",
              "passTime": { "value": 1, "unit": "s" },
              "turnTime": { "value": 4, "unit": "s" }
            }
          },
          { "op": "add_object", "object": { "id": "out", "kind": "Sink", "name": "Dispatch" } },
          { "op": "connect", "from": "src", "to": "infeed" },
          { "op": "connect", "from": "infeed", "to": "turn" },
          { "op": "connect", "from": "turn", "to": "out" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 1,
        "seed": 1,
        "horizon": { "value": 1, "unit": "h" },
        "warmup": { "value": 10, "unit": "min" }
      }
    },
    { "tool": "results_get", "arguments": { "runId": "$runId" } }
  ],
  "check": [
    { "path": "system.throughputPerHour.mean", "min": 899, "max": 901 },
    { "path": "objects.id=turn.metrics.timeInObjectMean.mean", "equals": 4 },
    { "path": "objects.id=infeed.metrics.occupancyMean.mean", "min": 7.5, "max": 8 }
  ]
}
```

## A forklift that carries parts

A `Fleet` holds `vehicles` of one type, each carrying up to `loads` entities at once (default 1; it picks them all up, then drops them off, in request order): a preset (`forklift` 2.5 m/s, `agv` 1 m/s, `amr` 1.5 m/s, each speeding up and braking at its own rate) or `{"kind": "custom", speed, acceleration, deceleration}`. A `Fleet Transport` placed in the flow has one of the fleet's vehicles drive from wherever it is to the object feeding the transport, load (`loadTime`), drive to the object it feeds and unload (`unloadTime`). The fleet, every pickup and every drop-off need a placement. `guidance` is `{"kind": "free"}` (straight across the floor, around walls) or `{"kind": "network"}` (only along networks); with `"zoneControl": true` one vehicle at a time in each `zone` area and, on networks, at each corner, and a run whose vehicles block each other in a cycle stops with error `deadlock` naming them. `dispatch` picks the vehicle: `nearestIdle` (default), `fifo` (free longest), `priority` or `expression` (which waiting request first), or `external` for a policy through `env_reset` / `env_step` (skill `torvel-experiments`, `policies.md`). `parking` is `home` (default) or `stay`; a `battery` makes vehicles charge at home below `rechargeBelow` percent. The fleet's `utilizationCalendar` is the share of vehicle time on a job (to the unload) and `travelShare` the share spent driving.

Here one forklift lives at (0, 0); parts appear every 10 minutes at (40, 0) and go to (80, 0).

By hand: a forklift needs 2.5² / (2 × 0.8) + 2.5² / (2 × 1) = 7.03 m to reach 2.5 m/s and stop again, so 40 m takes 2.5 / 0.8 + 2.5 / 1 + (40 − 7.03) / 2.5 = 18.81 s and 80 m takes 34.81 s. Per part it drives 18.81 s empty and 18.81 s loaded (on the job 37.63 of 600 s, 0.063), then 34.81 s home: driving 72.44 of 600 s (`travelShare` 0.121).

```json
{
  "example": "forklift-carry",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Forklift" } },
    {
      "tool": "model_apply",
      "arguments": {
        "expectedRevision": "$revision",
        "ops": [
          { "op": "add_entity_type", "entityType": { "id": "part", "name": "Part" } },
          {
            "op": "add_object",
            "object": {
              "id": "forklifts",
              "kind": "Fleet",
              "name": "Forklifts",
              "vehicles": 1,
              "vehicle": { "kind": "preset", "preset": "forklift" }
            },
            "placement": { "x": 0, "y": 0, "size": { "width": 3, "depth": 2, "height": 2 } }
          },
          {
            "op": "add_object",
            "object": {
              "id": "src",
              "kind": "Source",
              "name": "Goods in",
              "entityType": "part",
              "interarrival": { "kind": "constant", "value": 10, "unit": "min" }
            },
            "placement": { "x": 40, "y": 0, "size": { "width": 2, "depth": 2, "height": 1 } }
          },
          {
            "op": "add_object",
            "object": {
              "id": "carry",
              "kind": "Fleet Transport",
              "name": "Carry",
              "fleet": "forklifts"
            }
          },
          {
            "op": "add_object",
            "object": { "id": "out", "kind": "Sink", "name": "Goods out" },
            "placement": { "x": 80, "y": 0, "size": { "width": 2, "depth": 2, "height": 1 } }
          },
          { "op": "connect", "from": "src", "to": "carry" },
          { "op": "connect", "from": "carry", "to": "out" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 2,
        "seed": 1,
        "horizon": { "value": 8, "unit": "h" },
        "warmup": { "value": 1, "unit": "h" }
      }
    },
    { "tool": "results_get", "arguments": { "runId": "$runId" } }
  ],
  "check": [
    { "path": "objects.id=forklifts.metrics.utilizationCalendar.mean", "min": 0.062, "max": 0.064 },
    { "path": "objects.id=forklifts.metrics.travelShare.mean", "min": 0.12, "max": 0.122 }
  ]
}
```

## A rack that stores and retrieves

A `Rack` stores loads in addressed slots: `structure` is `{"kind": "rack", aisles, bays, levels, slotsPerBay, deep: "single" | "double", bayWidth, levelHeight, aisleWidth, faceDepth}` (shelving on both sides of each aisle) or `{"kind": "floor", aisles, lanes, laneDepth, stack, laneWidth, aisleWidth, loadDepth}` (lanes on the floor). `handling` is the units that store and retrieve: `units`, `horizontal` and `vertical` speeds, `motion` (`simultaneous`: a trip takes the longer of the two axes; `sequential`: their sum) and `handleTime` at the slot. Every trip starts at the I/O point, the front of aisle 1. `putAway` picks the slot (`nearest`, `random`, `class` with ABC shares, `zone` by aisle and level, or an `expression` giving a slot number) and `pick` the load to retrieve (`fifo`, `lifo`, `nearest`, or by attribute); a load becomes ready after its `dwell`. An `Order Picking` object walks the aisles of a rack to pick each order's lines from a table (`routing` `sShape`, `largestGap` or `nearestNeighbour`; `batch` orders per tour). A `Crane` carries from the objects feeding it to the one it feeds under its placed rectangle (one or two on a runway); a `Lift` carries a cabin-full to the level of the object it feeds. The rack's `utilizationCalendar` is the share of handling-unit time on a job and `travelShare` the share spent moving.

Here one aisle has three 2 m bays on one level, both sides: six slots with one-way trips of 1, 1, 3, 3, 5 and 5 s at 1 m/s. A part arrives every 2 minutes and stays 10 minutes.

By hand: five loads are stored when the next one arrives, so the six slots are used in turn and the mean trip is 3 s. Each load takes a store (3 + 5 + 3 s) and a retrieval (3 + 5 + 3 s): 22 s of the unit's time per 120 s, `utilizationCalendar` 0.1833, of which 12 s is moving, `travelShare` 0.1.

```json
{
  "example": "rack-store-retrieve",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Rack" } },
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
              "name": "Goods in",
              "entityType": "part",
              "interarrival": { "kind": "constant", "value": 2, "unit": "min" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "rack",
              "kind": "Rack",
              "name": "Rack",
              "structure": {
                "kind": "rack",
                "aisles": 1,
                "bays": 3,
                "levels": 1,
                "bayWidth": { "value": 2, "unit": "m" },
                "levelHeight": { "value": 1.5, "unit": "m" },
                "aisleWidth": { "value": 3, "unit": "m" },
                "faceDepth": { "value": 1, "unit": "m" }
              },
              "handling": {
                "horizontal": { "value": 1, "unit": "m/s" },
                "vertical": { "value": 1, "unit": "m/s" },
                "handleTime": { "value": 5, "unit": "s" }
              },
              "dwell": { "kind": "constant", "value": 10, "unit": "min" }
            }
          },
          { "op": "add_object", "object": { "id": "out", "kind": "Sink", "name": "Goods out" } },
          { "op": "connect", "from": "src", "to": "rack" },
          { "op": "connect", "from": "rack", "to": "out" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 1,
        "seed": 1,
        "horizon": { "value": 8, "unit": "h" },
        "warmup": { "value": 1, "unit": "h" }
      }
    },
    { "tool": "results_get", "arguments": { "runId": "$runId" } }
  ],
  "check": [
    { "path": "objects.id=rack.metrics.utilizationCalendar.mean", "min": 0.183, "max": 0.1837 },
    { "path": "objects.id=rack.metrics.travelShare.mean", "min": 0.0998, "max": 0.1002 }
  ]
}
```

## Bags filled from a bulk supply

Fluid and bulk material moves between `Bulk supply`, `Tank`, `Pipe`, `Valve`, `Blender` and `Bulk drain` objects; every fluid connection has a `Pipe` or `Valve` at one end, which caps the rate (`maxRate`, none for no cap). A `Tank` has a `capacity`, an `initial` level and `thresholds` (`high` or `low` at a `level`) whose `actions` set valves' `opening` (0 to 1); a `Valve` may instead follow an expression (`control: {"kind": "expression", "expr": ...}`) read at each fluid event. Rates change only at events and are shared by `priority`, then in proportion to each pipe's `maxRate`, so levels are straight lines and threshold times are exact. A `Filler` takes an entity and fills it with `amount` from its fluid inputs at up to `rate`, then sends it on (`amountAttribute` and `productAttribute` record what went in); a `Discharger` empties each entity's amount into its outputs. Results give each fluid object `amountIn`, `amountOut` and, for a tank, `levelMean`, in its own unit (litres or kilograms).

Here a bag arrives every 2 minutes and the filler puts 1 t of grain in it at up to 20 kg/s, but the chute from the supply carries only 10 kg/s.

By hand: the chute binds, so each bag takes 1000 / 10 = 100 s, `timeInObjectMean` 100 s, and the filler draws 1000 kg every 120 s. Over the 7 h after warm-up that is 210 bags, `amountIn` 210,000 kg.

```json
{
  "example": "bulk-bag-filler",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Bag filling" } },
    {
      "tool": "model_apply",
      "arguments": {
        "expectedRevision": "$revision",
        "ops": [
          { "op": "add_entity_type", "entityType": { "id": "bag", "name": "Bag" } },
          {
            "op": "add_object",
            "object": {
              "id": "bags",
              "kind": "Source",
              "name": "Empty bags",
              "entityType": "bag",
              "interarrival": { "kind": "constant", "value": 2, "unit": "min" }
            }
          },
          {
            "op": "add_object",
            "object": { "id": "grain", "kind": "Bulk supply", "name": "Grain", "product": "grain" }
          },
          {
            "op": "add_object",
            "object": {
              "id": "chute",
              "kind": "Pipe",
              "name": "Chute",
              "maxRate": { "value": 10, "unit": "kg/s" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "fill",
              "kind": "Filler",
              "name": "Bag filler",
              "amount": { "value": 1, "unit": "t" },
              "rate": { "value": 20, "unit": "kg/s" }
            }
          },
          { "op": "add_object", "object": { "id": "out", "kind": "Sink", "name": "Full bags" } },
          { "op": "connect", "from": "bags", "to": "fill" },
          { "op": "connect", "from": "fill", "to": "out" },
          { "op": "connect", "from": "grain", "to": "chute" },
          { "op": "connect", "from": "chute", "to": "fill" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 1,
        "seed": 1,
        "horizon": { "value": 8, "unit": "h" },
        "warmup": { "value": 1, "unit": "h" }
      }
    },
    { "tool": "results_get", "arguments": { "runId": "$runId" } }
  ],
  "check": [
    { "path": "objects.id=fill.metrics.timeInObjectMean.mean", "min": 99.9, "max": 100.1 },
    { "path": "objects.id=fill.metrics.amountIn.mean", "min": 209999, "max": 210001 }
  ]
}
```

## A train that shuttles parts along a line

A `Rail Yard` is nodes (floor-plan metres) and the tracks between them; a node where three tracks meet needs a switch (`{node, toe, normal, reverse}`), which trains throw on their way (`throwTime`, default 5 s). Every track is a signalling block one train holds at a time: a train sets its route block by block, waits at a taken one, and brakes so it stops before it. A `Train` runs on a yard: a `locomotive` (`speed`, `acceleration`, `deceleration`, `length`), `cars` groups (`count`, `length`, `capacity`), a `start` track with the end its locomotive faces, and an `itinerary` of steps: `move` to a track, `load` and `unload` at a `Rail Transport`, `wait`, `couple` cars standing on a track, `decouple` some; `repeat` starts it over. A `Rail Transport` sits in the flow: parts wait in it until a train loads them on its `loadTrack`, and leave it to the next object when the train unloads them on its `unloadTrack`. A train stops with its leading end at the far end of the track it runs to, and may reverse to get there.

Here a 600 m line has a 200 m loading track and a 400 m unloading track; one car holds one part, and a part arrives every 10 minutes.

By hand: from rest the train needs 100 m to reach 10 m/s (20 s at 0.5 m/s²) and 50 m to stop (10 s at 1 m/s²), so a run of d ≥ 150 m takes 30 + (d − 150) / 10 s. The train is 35 m long (locomotive 20 m, car 15 m). The first trip starts with its front at 200 m and runs 400 m. Every later trip starts from the end of the line: after unloading it stands from 565 to 600 m, runs back 565 m to stop at 0, loads, and runs 565 m out again: 30 + 41.5 = 71.5 s each way. After the warm-up every part rides 71.5 s, waits for nothing (the train is back 143 s after it left), and is aboard 71.5 of every 600 s: the train's mean occupancy is 0.119.

```json
{
  "example": "rail-shuttle",
  "calls": [
    { "tool": "project_new", "arguments": { "name": "Rail shuttle" } },
    {
      "tool": "model_apply",
      "arguments": {
        "expectedRevision": "$revision",
        "ops": [
          { "op": "add_entity_type", "entityType": { "id": "part", "name": "Part" } },
          {
            "op": "add_object",
            "object": {
              "id": "yard",
              "kind": "Rail Yard",
              "name": "Yard",
              "nodes": [
                { "id": "dock", "x": 0, "y": 0 },
                { "id": "a", "x": 200, "y": 0 },
                { "id": "far", "x": 600, "y": 0 }
              ],
              "tracks": [
                { "id": "load", "from": "dock", "to": "a" },
                { "id": "unload", "from": "a", "to": "far" }
              ]
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "src",
              "kind": "Source",
              "name": "Goods in",
              "entityType": "part",
              "interarrival": { "kind": "constant", "value": 10, "unit": "min" }
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "carry",
              "kind": "Rail Transport",
              "name": "By rail",
              "yard": "yard",
              "loadTrack": "load",
              "unloadTrack": "unload"
            }
          },
          {
            "op": "add_object",
            "object": {
              "id": "shuttle",
              "kind": "Train",
              "name": "Shuttle",
              "yard": "yard",
              "locomotive": {
                "speed": { "value": 10, "unit": "m/s" },
                "acceleration": { "value": 0.5, "unit": "m/s2" },
                "deceleration": { "value": 1, "unit": "m/s2" }
              },
              "cars": [{ "count": 1, "capacity": 1 }],
              "start": { "track": "load", "facing": "a" },
              "itinerary": [
                { "kind": "load", "transport": "carry", "until": "full" },
                { "kind": "unload", "transport": "carry" }
              ],
              "repeat": true
            }
          },
          { "op": "add_object", "object": { "id": "out", "kind": "Sink", "name": "Goods out" } },
          { "op": "connect", "from": "src", "to": "carry" },
          { "op": "connect", "from": "carry", "to": "out" }
        ]
      }
    },
    {
      "tool": "simulation_start",
      "arguments": {
        "wait": true,
        "replications": 2,
        "seed": 1,
        "horizon": { "value": 8, "unit": "h" },
        "warmup": { "value": 1, "unit": "h" }
      }
    },
    { "tool": "results_get", "arguments": { "runId": "$runId" } }
  ],
  "check": [
    { "path": "objects.id=carry.metrics.timeInObjectMean.mean", "equals": 71.5 },
    { "path": "objects.id=shuttle.metrics.occupancyMean.mean", "min": 0.118, "max": 0.12 }
  ]
}
```
