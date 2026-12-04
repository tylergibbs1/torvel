# Simulation semantics

- Time is integer ticks of 1 ms. Durations are converted once, rounded half-to-even. Events with `t < horizon` are processed.
- Simultaneous events run by phase: departures, then failures/repairs/shift changes, then arrivals, then dispatch; ties by insertion order.
- A finished entity keeps its processing slot until downstream accepts it. Multi-resource requests are acquired atomically.
- Failures preempt processing; repaired stations resume with the remaining time. Shifts are non-preemptive.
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
