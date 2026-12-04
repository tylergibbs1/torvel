# Movement reference: worked examples

Each example is a list of tool calls with the result it must produce. Torvel's tests run every example in this file, so the calls and numbers here are current. A check path walks the reply; a step such as `id=desk` picks the list item with that id.

## A help desk is a queue

Visitors arrive at random, 120 an hour, walk to a desk and are served one at a time in exactly 20 s, then leave.

By hand: utilisation ρ = 120 × 20 / 3600 = 0.67. A single server with Poisson arrivals and a fixed service time has a mean wait of ρs / (2(1 − ρ)) = 0.67 × 20 / 0.67 = 20 s. One hour of one seed lands within a few seconds of that.

```json
{
  "example": "help-desk",
  "calls": [
    {
      "tool": "pedestrian_run",
      "arguments": {
        "scenario": {
          "duration": { "value": 1, "unit": "h" },
          "areas": [
            {
              "id": "desk",
              "kind": "service",
              "polygon": [[9, 3], [11, 3], [11, 7], [9, 7]],
              "servers": [[10, 5]],
              "queue": { "head": [8.5, 5], "toward": [0, 5] },
              "serviceTime": { "kind": "constant", "value": 20, "unit": "s" }
            },
            { "id": "door", "kind": "exit", "polygon": [[18, 0], [20, 0], [20, 10], [18, 10]] }
          ],
          "sources": [
            {
              "id": "visitors",
              "polygon": [[1, 1], [3, 1], [3, 9], [1, 9]],
              "arrivals": { "kind": "rate", "perHour": 120 },
              "route": ["desk", "door"]
            }
          ]
        }
      }
    }
  ],
  "check": [
    { "path": "services.id=desk.meanWaitS", "min": 14, "max": 28 },
    { "path": "services.id=desk.served", "min": 95, "max": 145 }
  ]
}
```

## Sixty people through a one-metre door

Sixty people leave an 8 m × 5 m room through a corridor 1 m wide. Laboratory runs of this set-up (Seyfried et al. 2009) measured about 1.9 people per metre per second; this model passes about 1.5, the price of matching Weidmann's speeds in open corridors. So the last is through about 60 / 1.5 = 40 s after the first, plus a few seconds' walk to the door. The counter line across the corridor counts every crossing.

```json
{
  "example": "room-bottleneck",
  "calls": [
    {
      "tool": "pedestrian_run",
      "arguments": {
        "scenario": {
          "duration": { "value": 60, "unit": "s" },
          "walls": [
            [[8, 0], [0, 0], [0, 5], [8, 5], [8, 3], [10.8, 3]],
            [[8, 0], [8, 2], [10.8, 2]]
          ],
          "areas": [
            { "id": "out", "kind": "exit", "polygon": [[13, 0], [15, 0], [15, 5], [13, 5]] }
          ],
          "sources": [
            {
              "id": "crowd",
              "polygon": [[0.3, 0.3], [5, 0.3], [5, 4.7], [0.3, 4.7]],
              "arrivals": { "kind": "batch", "count": 60 },
              "route": ["out"]
            }
          ],
          "counters": [{ "id": "door", "from": [9.4, 0], "to": [9.4, 5] }]
        }
      }
    }
  ],
  "check": [
    { "path": "counters.id=door.forward", "equals": 60 },
    { "path": "exited", "equals": 60 },
    { "path": "travelTimeS.max", "min": 35, "max": 60 }
  ]
}
```

## Check walking speeds against Weidmann

Speeds in a looped corridor fall with density. Each point carries Weidmann's planning value at the same density; the model stays within 0.2 m/s of it from 0.5 to 3.5 walkers per m².

```json
{
  "example": "fundamental-diagram",
  "calls": [{ "tool": "pedestrian_fundamental_diagram", "arguments": { "densities": [0.5, 2] } }],
  "check": [
    { "path": "points.0.speed", "min": 1.0, "max": 1.4 },
    { "path": "points.1.speed", "min": 0.45, "max": 0.85 }
  ]
}
```

## A signal below and above capacity

One lane, 400 m to a signal that is green 30 s in a 68 s cycle (30 s green, 3 s amber, 1 s all-red, then the same for the cross street).

By hand: a lane discharges about 1,850 vehicles per hour of green, so capacity is about 1,850 × 32 / 68 ≈ 870 an hour counting the amber that drivers use. At 600 an hour the degree of saturation is about 0.7 and Webster's delay is about 17 s on top of the 52 s free run, so the mean trip is about 70 s.

```json
{
  "example": "signal-under-capacity",
  "calls": [
    {
      "tool": "traffic_run",
      "arguments": {
        "scenario": {
          "duration": { "value": 1, "unit": "h" },
          "roads": [
            {
              "id": "approach",
              "points": [[0, 0], [400, 0]],
              "end": { "kind": "signal", "signal": "lights" }
            },
            { "id": "onward", "points": [[410, 0], [700, 0]] }
          ],
          "turns": [{ "from": "approach", "to": "onward" }],
          "signals": [
            {
              "id": "lights",
              "phases": [
                { "roads": ["approach"], "green": 30 },
                { "roads": ["onward"], "green": 30 }
              ]
            }
          ],
          "sources": [
            { "id": "arrivals", "perHour": 600, "routes": [{ "roads": ["approach", "onward"] }] }
          ],
          "detectors": [{ "id": "line", "road": "approach", "at": 400 }]
        }
      }
    }
  ],
  "check": [
    { "path": "detectors.id=line.count", "min": 520, "max": 680 },
    { "path": "sources.id=arrivals.waiting", "equals": 0 },
    { "path": "travelTimeS.mean", "min": 62, "max": 82 }
  ]
}
```

At 1,200 an hour the same lane is over capacity: the line passes its capacity, not the demand, and the rest wait at the entry.

```json
{
  "example": "signal-over-capacity",
  "calls": [
    {
      "tool": "traffic_run",
      "arguments": {
        "scenario": {
          "duration": { "value": 1, "unit": "h" },
          "roads": [
            {
              "id": "approach",
              "points": [[0, 0], [400, 0]],
              "end": { "kind": "signal", "signal": "lights" }
            },
            { "id": "onward", "points": [[410, 0], [700, 0]] }
          ],
          "turns": [{ "from": "approach", "to": "onward" }],
          "signals": [
            {
              "id": "lights",
              "phases": [
                { "roads": ["approach"], "green": 30 },
                { "roads": ["onward"], "green": 30 }
              ]
            }
          ],
          "sources": [
            { "id": "arrivals", "perHour": 1200, "routes": [{ "roads": ["approach", "onward"] }] }
          ],
          "detectors": [{ "id": "line", "road": "approach", "at": 400 }]
        }
      }
    }
  ],
  "check": [
    { "path": "detectors.id=line.count", "min": 780, "max": 960 },
    { "path": "sources.id=arrivals.waiting", "min": 150 }
  ]
}
```

## Linking walkers and vehicles to the open project

`pedestrian_run` and `traffic_run` stand alone. To make what the project draws in Layout (`layout.json` `movement`) part of its process, add couplings with `dynamics_apply {ops: [{op: "set_couplings", couplings}]}` and run `hybrid_run`; `hybrid_validate` names what is not drawn.

- `walkerService {area, source}`: a walker at a server of a service area becomes an entity at `source` and stands there until it leaves a sink. Seize a resource pool in the process to decide who serves it and for how long.
- `walkerStaff {walkers, pool}`: the pool starts empty; each walker from that source who reaches its exit adds one unit.
- `vehicleArrivals {road, source}`: each vehicle that leaves the network at the end of `road` arrives at `source`.
- `vehicleDepartures {sink, vehicles}`: each entity leaving `sink` sends a vehicle from that source, which then makes no arrivals of its own.

Read `runs[].movement`: `served`, `staff`, `delivered` and `sent` count what crossed each link.

## Trucks through a site entrance, unloaded by the process

The site-entrance sample draws a signalised junction and links it to its dock in `dynamics.json`: `vehicleArrivals` makes every truck that turns in on `site-in` an arrival at the source `src_trucks`, and `vehicleDepartures` sends a truck from `outbound-trucks` each time one leaves through `sink_away`. Trucks turn in at about 5 an hour, so the 24-hour run should deliver about 120 (Poisson, so 80 to 160), every one of them should be the dock's arrival, and about as many should drive away as the dock finished.

```json
{
  "example": "site-entrance-linked",
  "calls": [
    { "tool": "sample_open", "arguments": { "name": "site-entrance" } },
    { "tool": "hybrid_run", "arguments": {} }
  ],
  "check": [
    { "path": "runs.0.movement.delivered.site-in", "min": 80, "max": 160 },
    { "path": "runs.0.driven.src_trucks", "min": 80, "max": 160 },
    { "path": "runs.0.movement.sent.outbound-trucks", "min": 70 }
  ]
}
```
