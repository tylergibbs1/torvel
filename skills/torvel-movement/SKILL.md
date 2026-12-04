---
name: torvel-movement
description: Simulate people walking (halls, corridors, counters, exits) or vehicles on roads (lanes, signals, give-way lines, stops) in Torvel, and check the answer against a hand calculation. Read this before pedestrian_run or traffic_run.
---

# Pedestrians and road traffic in Torvel

Both run a whole scenario in one call and return a summary; neither touches the open project. Same seed, same result, bit for bit.

- `pedestrian_run {scenario}`: walkers in continuous space (social force model) around walls, through route areas: `goal`, `wait` (stand for a dwell), `service` (one FIFO line feeding servers) and `exit`.
- `traffic_run {scenario}`: vehicles on lanes (Intelligent Driver Model, MOBIL lane changes), roads joined by `turns`, ends controlled by `signal`, `yield` or `stop` lines, `curb` stops and parking `lot`s.
- `pedestrian_fundamental_diagram {densities}`: speed and flow against density in a looped corridor, next to Weidmann's planning curve. Use it to check walking parameters, not to answer a layout question.

## Workflow

1. **Work out the answer by hand first.** A counter is a queue: a single server with arrivals λ and a fixed service time s has utilisation ρ = λs and mean wait ρs / (2(1 − ρ)). A door passes about 1.3 to 1.9 people per metre of width per second. A signalised lane discharges about 1,800 to 1,900 vehicles per hour of green.
2. **Draw in metres.** Walls are polylines; areas and sources are polygons; a road is its centreline in the driving direction, and lane 0 is the rightmost.
3. **Run and compare.** Read `exited` against what came in, then the numbers you predicted: `services` waits, `counters` crossings, `density.peak`, or `detectors` counts, `roads` queues and `travelTimeS`.
4. **Look closer only when needed.** `densityMap: true` adds the time-averaged density grid; `track: {sampleMs}` adds keyframed positions (millimetres) to play back or plot.

## Reading the result

- Pedestrians: `waitingToEnter` counts walkers who found no free spot at their source: the source polygon is too small for its arrivals. `inside` at the end with a long `duration` means someone could not reach the next area (a wall closes it off).
- Traffic: `sources[].waiting` is the backlog at the entry. When it grows the first road is full: demand exceeds capacity somewhere downstream. `roads[].spillbackS` is how long a queue filled a whole road.
- `travelTimeS` covers only those who left. For traffic it starts when the vehicle arrives at its source, so entry backlog counts as delay.

## Linked to the project

`hybrid_run` joins drawn walkers and vehicles to the process through couplings (`reference.md`).

## Known traps

- Every route must end at an `exit` area (pedestrians); every consecutive pair of roads on a route needs a `turn` (traffic). The schema says which one is missing.
- A `batch` source places everyone at time 0. At more than about 2 walkers per m² some wait to appear; give the source a larger polygon.
- A signal phase lists the roads that get green; a road on no phase is red forever. Give the other phase a real or dummy road.
- `stop` lines make the driver halt before gap acceptance; `yield` does not. `criticalGap` is seconds to the junction for priority vehicles.
- Results are model outputs, not a safety certificate. Evacuation or crowd-safety sign-off needs a validated, accredited method.

Worked examples with the numbers they must produce are in `reference.md`; parameters and validation are in docs/movement-models.md in the source.
