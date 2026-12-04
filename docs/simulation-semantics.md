# Simulation semantics

- Time is integer ticks of 1 ms. Durations are converted once, rounded half-to-even. Events with `t < horizon` are processed.
- Simultaneous events run by phase: departures, then failures/repairs/shift changes, then arrivals, then dispatch; ties by insertion order.
- A finished entity keeps its processing slot until downstream accepts it. Multi-resource requests are acquired atomically.
- Failures preempt processing; repaired stations resume with the remaining time. Shifts are non-preemptive.
- Hybrid runs: at each instant, continuous parts step first, then the DES phases, agent timers, agent messages, and condition transitions until none fires; events between steps see the last step's values. Full rule: [hybrid-time.md](hybrid-time.md).
- Statistics cover `[warmup, horizon)`; every metric's definition is recorded in the run manifest.

Full decisions and their reference fixtures: [PLAN.md](PLAN.md). Statistics and verdicts: [DESIGN.md](DESIGN.md), "Comparisons and verdicts".

## Process blocks

Each contract below is pinned by the reference fixtures named after it (`packages/fixtures/src/reference/`).

### Seize and Release (resources held across objects)

- **Seize** (`seize`) takes resource units for the entity. The entity keeps them while it moves through any objects after the Seize, until a **Release** gives them back or it leaves the system (a sink, a full dropping queue, scrap). Leaving the system always gives back whatever is still held.
- Entities wait inside the Seize, up to its `capacity`, each with its own request. `resourceSets` are alternatives in order of preference: the request is granted the first set whose every pool has the units, all at once. A set with several pools is all-or-nothing.
- Requests from every Seize and every Service that share a pool form one queue: by rank (a Seize's `priority` attribute, highest first by default; none ranks 0), then by the time the entity started waiting, then by request order. Order is strict per pool: while an earlier request is short in a pool, no later request takes units from that pool. A granted entity leaves the Seize in grant order as soon as the next object accepts it.
- **Release** (`release`) takes no time and holds nothing. It gives back everything the entity holds, or only units of the listed `pools`. The entity first enters the next object; the freed units are then handed out in request order, so a Release straight into a Seize of the same pool does not jump the queue.
- Batching keeps units: a batch takes over what its members hold; a split's first piece takes over what its parent held. An entity batched while it waits to get preempted units back gives up that wait.
- **Preemption.** A Seize request may take units from holders of strictly lower rank whose own Seize allows it (`preemption` other than `none`). Victims are chosen in the short pool, lowest rank first, then the most recent seize. Preemption happens in its own dispatch-phase step at the same instant the request could not be served. The holder's policy:
  - `wait`: the units go back; the entity's timed activity (Delay, Move To, Storage dwell, Service processing) stops, and it cannot leave its object until it gets the same units again, ahead of later requests of its rank. Its activity then resumes with the time that was left.
  - `seizeAnyOther`: as `wait`, but it gives back everything it took at that Seize and takes whichever of that Seize's sets comes free first.
  - `terminate`: it gives back every unit it holds and leaves the system at once, counted as scrapped (trace `preempt`, then `scrap`).
- A Service holding a frozen entity reports `waitingResource`. A Seize reports `waitingResource` while anyone waits for units and `blocked` while a granted entity cannot leave.
- Fixtures: `seize-holds-across-objects`, `seize-alternatives`, `preemption-wait`, `preemption-seize-any-other`, `preemption-terminate`.

### Calendars, breaks and maintenance

- A schedule repeats every `cycle` (168 h makes a weekly calendar). At time `t` it is closed if `t` falls in a dated `exception` (model time from the start of the run), else closed if `t mod cycle` falls in a `break`, else open if it falls in a `shift`, else closed. Breaks and exceptions win over shifts.
- Closing is non-preemptive, as for shift ends: a station starts no new work but finishes what it holds; a pool hands out no new units but units in use stay with their holder. Time closed and idle counts as `offShift`.
- A shift's `capacity` is how many units of a pool on that schedule are on duty. A pool never hands out more than its on-duty units; when fewer come on duty than are in use, nothing is taken back, and no new unit goes out until use falls below the new number. Scheduled utilization divides busy unit-time by on-duty unit-time.
- Duty changes run in the failure phase, so work that ends at the same instant finishes first.
- **Maintenance** on a Service is a planned stop of `duration` once `every` has passed since the last one ended (`calendar`) or after `every` of processing (`busy`). When it falls due, the job in progress finishes and no new one starts; then the station is `down` for the duration (trace `maintenanceStart`, `maintenanceEnd`). It runs independently of random `downtime`: the station is down while either holds it, and paused work resumes only when both have let go.
- Fixtures: `breaks-and-exceptions`, `shift-capacity`, `planned-maintenance`.

### Setup (changeovers)

- A Service with `setup` remembers the entity type it started last (one per station, whatever the slot). Before processing an entity it first spends the changeover time listed for (that type → this type), else `otherwise` when the types differ, else nothing. The first entity of a run needs no setup.
- The setup time is sampled when the entity is accepted, after its process time, from its own stream. Setup and processing run back to back in the same slot and hold the same resource units; a failure, maintenance or preemption pauses either and resumes it with the time left.
- Station state `setup` covers time when no slot is processing and at least one is setting up (busy wins over setup). Setup is not counted as busy in utilization. Trace `setup` marks the start of a setup.
- Results stored before the `setup` state existed read 0 s for it.
- Fixture: `setup-matrix`.

### Gate, Match, Assemble and Unbatch

- **Gate** (`gate`) takes no time and holds nothing. While closed it refuses every offer; the entity waits where it is (in the object before it) and the gate keeps its own line of refused offers, woken when it opens. While open, an entity passes when the next object takes it. A `schedule` gate is open while its schedule is (breaks and exceptions close it); a `takt` gate gets `count` passes at time 0 and at every multiple of `interval`, and passes not used by the next multiple lapse. Opening and closing run in the failure phase (trace `gateOpen`, `gateClose`); a closed gate reports `offShift`, an open one `idle`. A closed gate is not blocking, so the work held in front of it is simply waiting.
- **Match** (`match`) pairs an entity of its first entity type with one of its second. An arriving entity takes the earliest waiting entity of the other type whose `key` attribute is equal (with no key, the earliest); both then leave, first-type entity first (trace `match` names it). Each type has its own `capacity`, counting its entities waiting for a partner or to leave, and its own line of refused offers, so a full side never holds up the other. An entity of neither type is refused for good.
- **Assemble** (`assemble`) collects its bill of materials, `quantity` entities of each listed type, each type in its own place and line. When every part is there, the parts are replaced by one entity of `outputEntityType` that keeps them as members, created at the oldest part's creation time and holding every unit the parts held (trace `assemble`). It takes no time: model the work with a Service after it. It takes no parts while the assembly waits to leave, and an entity of an unlisted type is refused for good.
- **Unbatch** (`unbatch`) replaces an entity made by a Batch or an Assemble with its members, in the order they were collected, each keeping its own type, attributes, creation time and members (so cycle time runs from when the part was made). The first member takes over the units the whole held. An entity made of nothing passes unchanged. It accepts the next entity once every member has left (trace `unbatch`).
- Validation warns when an entity type that a Match or Assemble does not take can reach it; it cannot tell after an Unbatch or an attribute-based router.
- Fixtures: `takt-gate`, `schedule-gate`, `match-by-key`, `match-lines-per-type`, `assemble-and-unbatch`, `unbatch-passes-singles`.

### Queue timeouts

- A queue with a `timeout` starts a clock for each entity when it enters, sampled from `after` on the queue's own stream. Leaving the queue the normal way stops the clock. The timeout runs in the departure phase, so an entity still waiting when its time runs out gives up even if a place frees downstream at that same instant (trace `timeout`).
- `leave` (`{"kind": "leave", "after": ...}`): the entity leaves the queue and the system, counted in the queue's `dropped` and the system's `dropped`, and gives back any units it holds.
- `divert`: the entity moves to `to`, a connected output other than the queue's main one. If that object refuses it, the entity waits for it inside the queue, still taking a place and no longer eligible for the main output; timed-out entities move on in the order they timed out.
- The queue counts both kinds in `timedOut` and both as exits. Queue wait (`queueWaitMean`) covers only entities released to the main output. Discipline (`fifo`, `lifo`, `priority` by an attribute) decides only who goes next to the main output; it does not change any clock.
- A queue drawn inside a Service in the editor has no timeout; one with a timeout is drawn on its own with a timeout port.
- Results stored before `timedOut` existed read 0 for it.
- Fixtures: `queue-timeout-leaves`, `queue-timeout-diverts`.

### Assign, condition routing and Measure start/end

- **Assign** (`assign`) takes no time and holds nothing. It sets each listed attribute when an entity first reaches it on a visit (before the next object is asked to take it), so a router straight after it decides on the new values. A `choice` value is drawn for every entity from the Assign's own stream, whether or not its type has the attribute; a type without it keeps going unchanged. Validation needs some entity type to define each attribute with the value's type.
- A router's `condition` rule tests its cases in order and sends the entity to the first whose `when` holds, else to `default`. `when` is an expression of type condition (`docs/expressions.md`); the old `{attribute, op, value}` form loads as the text `attribute op value` and behaves the same. An entity whose type lacks an attribute the condition reads fails that case. Like the other rules, the choice is made once per entity and waits for that target.
- An Assign or Source value of kind `expression` is evaluated for each entity when it passes; a missing value (an attribute its type lacks, a lookup key the table lacks) leaves the attribute as it was.
- **Measure start** (`measureStart`) stamps the time an entity passes it. **Measure end** (`measureEnd`) records, for each entity that passes, the time since it last passed any of its `starts`; one that passed none is not counted. Both take no time and hold nothing. The object metric `measuredMean` (result field `measured`) is the mean in seconds over the window. Entities made by a Batch or an Assemble start unstamped; an Unbatch's members keep their own stamps.
- Fixtures: `assign-then-condition`, `measure-start-to-end`.

### Expressions and tables

- The expression language, its grammar, types, functions and evaluation rules are in `docs/expressions.md`. Router conditions, Assign values and Delay and Service times take expressions; validation types every one against the model and names the field and the character where it fails.
- A Delay or Service time that is an expression is evaluated for each entity when its time starts. A number is read in the field's unit; a duration ignores the unit. The result is rounded to whole milliseconds (half to even). A time that is negative, not finite or missing fails the run with `expression_failed`, naming the object and the field.
- Draws in an expression (`uniform(a, b)` and the others) come from the object's own stream for that field, so adding one to one field changes no other draw.
- Tables (`model.tables`) hold typed rows inside model.json and are part of the model hash. Duration cells are in their column's unit; expressions read them as durations. `lookup` takes the first row whose key cell equals the key.

### Table source (arrivals from a table)

- `tableSource` creates entities of `entityType` from a model table and takes no inputs. Entities the next object refuses wait inside, in creation order; arrivals keep to the table.
- `trace`: one entity per row at the row's `at` time (a duration since the run start, converted to whole milliseconds exactly as a Duration is). Rows must be in time order; rows with the same time arrive in row order in that millisecond. `assign` copies cells into attributes (number and duration columns fill number attributes with the cell as written; text, enum and object columns fill text attributes). The run's warm-up does not shift the times.
- `rate`: a nonhomogeneous Poisson process with a piecewise-constant rate: row k gives `rate` arrivals per `per` from its `from` time to the next row's. The first period starts at 0. With `repeat` the pattern starts over every `repeat` (which must be longer than the last `from`); without it the last rate holds for ever, and a last rate of 0 ends the arrivals. Generated by thinning (Lewis and Shedler 1979): candidate times at the table's highest rate λ* from one stream, each kept with probability λ(t)/λ*. Candidate times are continuous; an arrival happens at its time rounded half to even to the millisecond. The expected count in any interval is the integral of the rate over it.
- Fixtures: `trace-arrivals` (hand trace, exact to the millisecond), `nhpp-rate-table` (throughput against the integrated rate), `expression-service-time`, `expression-assigned-delay`.

### Walking resources

- A resource pool with `movement` has units that walk. Each unit stands at a site: the pool's `home`, or a Service or Seize that takes the pool. All start at home.
- When a Service or Seize takes units, each is the idle unit nearest that object (ties go to home, then to the others in model order). A Service's slot waits until the last one arrives, in the waiting-for-resources state, then sets up if its changeover asks and processes; an entity granted units at a Seize waits there the same way before it may leave. A walking unit counts as in use.
- A walk takes the route rule of "Space markup" below: the shortest way along the layout's networks (Move To paths are segments of them), else around walls and no-go areas on one floor; sites on two levels need a network with a lift or ramp between them (error `no_route`). Walking time is the route's length over `speed`, rounded to whole milliseconds; a piece with a speed limit or a lift takes its own speed. Moving a placement or redrawing the markup changes the run's model hash.
- When the units are given back, with `return: "home"` they walk home and stay in use until they arrive; with `"stay"` they are idle at once. Units taken at a Seize count as standing at that Seize while held, wherever the entity takes them, so they walk home from there or wait there.
- Walking units taken at a Seize that allows `preemption` can be preempted once they have arrived there; on the way they cannot. A preempted unit is free at once where it stands (that Seize) and walks from there straight to the preempting Seize, never home first. The preempted entity's policy applies as for units that do not walk: with `wait` or `seizeAnyOther` the units it gets back walk to its Seize too, and its remaining time starts again only when the last one is there.
- Home or a taker without a placement is an error (`moving_resource`).
- The pool's `travelShare` (result field `utilization.travel`) is unit-time spent walking over capacity times the window. The motion log lists every walk (`walks`: pool, from, to, start and end), so playback draws units on their way.
- Fixtures: `walk-to-work-and-back`, `walk-and-stay`, `walk-along-aisle`, `seize-walking-units`, `walking-preemption-wait`, `walking-preemption-on-arrival`, `network-walk`, `network-tie-break`, `lift-to-mezzanine`.

## Space markup

Levels, networks, walls, semantic areas and floor-plan underlays live in `layout.json` (schema version 2). Routing is in `packages/model/src/space/`; the full decision is in [PLAN.md](PLAN.md), "Space markup and networks".

- **Routing graph.** Every corner of every network segment is a vertex; corners on one level whose coordinates round to the same millimetre are one junction. An object joins the graph at every vertex on its level inside its floor box, walking straight from its centre. `direction: "forward"` segments go one way. A ramp (a path segment whose nodes are on two levels) climbs evenly along its length; a lift's length is the straight 3D line between its nodes and it moves at its own `speed`.
- **Shortest route and ties.** Routes compare by length in whole micrometres (each piece rounded, then summed), then by fewer pieces, then by the corners they pass, read from the start: at the first corner where two routes differ, the one turning to the lower level, then smaller x, then smaller y, wins. Drawing order never decides. Fixture `network-tie-break`.
- **Time on a route.** A mover goes its own speed, capped on a piece by the segment's `speedLimit` and by a speed-limit area holding the piece's middle; a lift piece takes the lift's speed. Without caps the time is the route's length over the speed, exactly as before networks.
- **Areas.** `noGo` removes every network piece that enters it and blocks free-space walks; `speedLimit` caps as above; `service` and `parking` are marks for fleets and change no route today.
- **Walls.** A free-space walk (no network joins the two objects) crosses no wall and enters no no-go area: every wall piece is grown by half its thickness plus 0.25 m on every side, square to the piece, and every no-go area by 0.25 m with mitred corners, and the walk takes the exact shortest way that enters none of them (running along an outline is allowed), with the same tie rule; a walk starting or ending inside a grown outline keeps only to that obstacle's centre line or area; the straight line when nothing is in the way or there is no way round. A network segment drawn through a wall is walked as drawn and validation warns (`layout_mismatch`).
- **Move To on networks.** `travel: {kind: "network", speed}` takes the shortest route from the one object feeding the Move To to the one it feeds; no route is error `no_route`. `travel: {kind: "path", path}` follows one segment along its own corners. Both resolve at compile time and the model hash covers what they resolve to. Fixtures `move-along-network`, `transport-path`, `walk-along-aisle`.
- **Old layouts.** Version 1 `paths` become segments of a network `paths` (nodes `<path>_a` and `<path>_b`, the inner corners as `via`); the routing graph is the same, so every old project keeps its model hash (`packages/fixtures/test/space-migration.test.ts`).

## Conveyors

Belts (`conveyor`) and transfer devices (`transfer`) are the conveyor family (`packages/contracts/src/objects/conveyor.ts`); belts are drawn as layout `belts` (straight pieces and curves). The engine is event-based: it schedules only the instants an item reaches a decision point (the belt end, a station, the item it closes up on, the entry clearing). The full decision is in [PLAN.md](PLAN.md), "Conveyors".

- **Belt.** `length` is metres or `"drawn"` (the belt's drawn length: straights plus radius times angle of each curve, resolved at compile time and covered by the model hash). An item enters with its front at the start and leaves when its front reaches the end and the next object takes it, so an unobstructed trip is `length / speed`. Positions are kept in whole milliseconds of travel at the belt's speed: the length, the pitch and each station position are converted once, rounded half to even, so every event lands on a tick and gaps never drift.
- **Pitch and entry.** Pitch is `itemLength + gap`. An item may enter only when the last item on the belt is at least one pitch from the start, so a belt holds at most `floor(length / pitch) + 1` items.
- **Non-accumulating** (`belt.kind: "nonAccumulating"`): all items move together. The belt stops while its front item waits at the end for the next object, or while any station works; every item keeps its place and all restart together.
- **Accumulating** (`belt.kind: "accumulating"`): the belt keeps running. An item stops when its front reaches the end and cannot leave, when it reaches a station, or when it closes up to one pitch behind a stopped item; it restarts at the instant the item ahead restarts or leaves. Queued items stand exactly one pitch apart. A train of items closed up behind each other moves and stops as one, so a release costs one event, not one per item.
- **Stations** sit at a `position` from the belt start. Every item stops there for the station's `time` (sampled per item, an expression allowed). On an accumulating belt `stop: "item"` holds only that item (those behind queue up), `stop: "belt"` halts the whole belt; a non-accumulating belt always halts. Several stations at one instant start in belt order.
- **Speed changes** are belts in series: an item passes to the next belt when its front reaches the end and that belt's entry is clear (its own pitch).
- **Merges.** When a belt or transfer with several inputs frees its entry, `merge` picks who enters: `firstCome` (default) takes the item that has waited longest at the end of its input (by the time it was first refused), ties to the input connected first; `priority` takes the first input in `order` with an item waiting. An item offered while nobody waits enters at once.
- **Diverts.** A belt or transfer with several outputs needs `divert`, decided once per item when it reaches the end (a transfer: when it takes the item): `roundRobin` cycles through `to`; `condition` takes the first case whose `when` holds, else `default`; `destination` reads the item's text attribute `attribute` as an object id and takes the first output in `to` from which that object can be reached, else `default`. The item waits for its chosen output; a full output blocks the belt as above.
- **Transfers** (`transfer`) hold one item. Moving it takes `passTime` when its input and output are listed together in `straight`, else `turnTime`; then it waits for the output. A `turntable` turns back for another `turnTime` after a turned item leaves, before it takes the next. A stream of turned items through a turntable is capped at `3600 / (2 * turnTime)` per hour.
- **Metrics and conservation.** Both kinds report entered, exited, occupancy and time in object; at any instant entered = exited + items on the belt or device.
- **Gridlock.** Belts in a closed loop that fill up stop for good, like any blocked flow; the run reports them blocked rather than hanging.
- Fixtures: `conveyor-non-accumulating`, `conveyor-accumulating`, `conveyor-accumulation-spacing`, `conveyor-merge-first-come`, `conveyor-merge-priority`, `conveyor-divert-round-robin`, `conveyor-divert-condition`, `conveyor-divert-destination`, `conveyor-turntable-cycle`, `conveyor-station-stops-belt`, `conveyor-station-holds-item`, `conveyor-speed-change`.
