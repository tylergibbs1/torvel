# Hybrid time advance

How fixed-step (continuous) parts, discrete events and agent statecharts share one clock. The rule is implemented once, in `packages/stepper/src/hybrid.ts`; system dynamics (`packages/sd`) and agent-based models (`packages/abm`) run through it, and the DES engine is meant to plug in the same way (see [Wiring the DES engine](#wiring-the-des-engine)).

## The rule

Time is integer ticks of 1 ms, as in the DES engine. A continuous part has a step `h` that is a whole number of ticks, and its step boundaries are `start + k·h`. At every instant `t`, in this order:

| Order | Phase                                                               | What runs                                                                                                                                                                    |
| ----- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Step (`HybridPhase.Step = −1`)                                      | Every continuous part whose boundary is `t` integrates from `t − h` to `t`. All due parts compute before any publishes, so no part sees another's value at `t` early.        |
| 2     | DES phases 0–3 (departure, failure/repair/shift, arrival, dispatch) | The engine's existing order, unchanged.                                                                                                                                      |
| 3     | Agent timers (`4`)                                                  | Statechart timeouts and rate transitions.                                                                                                                                    |
| 4     | Agent messages (`5`)                                                | Message deliveries; a message sent at `t` is delivered at `t`, after the event that sent it.                                                                                 |
| 5     | Conditions                                                          | Condition transitions are evaluated (agents in index order) until none fires; events they schedule at `t` run first (back to 2). More than 1,000 rounds is a livelock error. |

Ties inside a phase go by insertion order (the heap's `seq`), as today. Then:

- **Zero-order hold.** An event between two boundaries sees the continuous state of the last boundary. Values are not interpolated.
- **Discrete changes to continuous state** (a delivery added to a stock, a parameter set by an event) land on the held state immediately; the next step integrates from it. This is equivalent to moving the change back to the last boundary; the timing error is at most `h`.
- **Conditions on continuous values** are seen at the first boundary where they hold, so a threshold crossing is detected late by less than `h`. Every boundary is an instant for the calendar, so the condition phase runs there even without events.
- **The horizon.** Steps that end at the horizon run; events at the horizon do not (`t < horizon`, as in the engine). The first instant (`start`) always runs, so conditions on the initial state are seen.
- **Within a step** the integrator holds every discrete input constant. System dynamics test inputs that switch (`STEP`, `PULSE`) switch only at boundaries, which keeps RK4 exact for a step input.

## Why this rule

- Two designs exist for mixed discrete-continuous simulation: one time-advance controller that owns both sides, or separate simulators that synchronise (Karanjkar and Joshi, "A Python-based mixed discrete-continuous simulation framework for digital twins", arXiv:2208.01408, 2022, §2). One controller is the only way to keep the engine's `(time, phase, seq)` order total, which every seeded result in Torvel depends on.
- The formal basis is Zeigler, Praehofer and Kim, _Theory of Modeling and Simulation_, 2nd ed. (2000), ch. 9: a combined discrete-event and differential-equation system (DEV&DESS) whose state events interrupt continuous integration. Torvel uses the simplest member of that family: fixed steps, events at their exact tick, state events detected at step resolution.
- Exact state-event location (root finding inside a step, Cellier and Kofman, _Continuous System Simulation_, 2006, ch. 9) is not done. It would make step sizes depend on the data and break bit-identical replay across runtimes; detection within `h` is documented instead, and the step-halving check (below) bounds its effect.
- Stepping before the events of the same instant means an event at a boundary sees the integrated value, matching how a system dynamics run reports a stock at time `t` (Sterman, _Business Dynamics_, 2000, Appendix A: the stock at `t` is computed from the flows over `[t − dt, t)`).
- Agent timers after the DES phases and messages after timers follow statechart run-to-completion semantics (Harel, "Statecharts: a visual formalism for complex systems", _Science of Computer Programming_ 8, 1987): a transition finishes its actions before a message it sent is processed.
- Conditions last, evaluated to quiescence: a condition can only change when an event or a step changed state, and every event and step is followed by the condition phase, so no polling is needed and no change is missed.

## Numerical integration

- **Euler** (`x += h·f(x, t)`), first order: global error proportional to `h`. **RK4**, the classical fourth-order Runge–Kutta method (Hairer, Nørsett and Wanner, _Solving Ordinary Differential Equations I_, 2nd ed., 1993, §II.1): global error proportional to `h⁴`. Both are pinned by fixtures in `packages/sd/test/closed-forms.test.ts`: exact one-step amplification (`(1 + rh)ⁿ` and the degree-4 Taylor polynomial), and the error ratio when `h` halves (2 for Euler, 16 for RK4).
- **Step size.** Sterman (2000, Appendix A) advises `dt` of a quarter to a tenth of the shortest time constant; the agent check is to halve `dt` and require final values to move by less than 0.1 %.
- **Determinism.** Model time is `start + k·dt`, never accumulated. Integration uses IEEE `+ − × ÷`, `Math.sqrt` (exactly rounded) and DetMath (`exp`, `log`) only, so the same model gives the same bits on every runtime; `scripts/check-layers.mjs` enforces it for `packages/stepper`, `packages/sd` and `packages/abm`.

## System dynamics semantics

- Stocks, flows, auxiliaries, parameters and lookups (Sterman 2000, ch. 6–7). Equations use the XMILE 1.0 expression language (OASIS Standard, 2015, §3), so files from other tools import without translation; `sd.convert` reads and writes XMILE.
- Delays and smooths (Sterman 2000, ch. 11): an order-`n` material delay is `n` first-order stocks, each holding `D/n`; an information delay (smooth) is `n` cascaded first-order smooths. Both start in equilibrium with their input unless an initial value is given. Step responses are pinned against the Erlang CDF in `packages/sd/test/functions.test.ts`.
- A loop of auxiliaries and flows with no stock or delay is an algebraic loop and is refused; initial values that loop are refused too.
- Units: each variable may declare units; equations are checked for dimensional consistency and each flow must be its stock's units per time unit (Sterman 2000, §2.3). Bare numbers match anything.
- Reference fixtures: exponential growth and decay, logistic growth and Bass diffusion (Bass, _Management Science_ 15(5), 1969) against their closed forms; SIR (Kermack and McKendrick, _Proc. R. Soc. A_ 115, 1927) against conservation, the final-size equation and the peak-prevalence formula. Tolerances are stated in each test.

## Agent-based semantics

- Each agent type has a statechart: states and transitions triggered by a **timeout** (fixed delay after entering the state), a **rate** (exponential delay, mean `1/rate`), a **condition** (see the condition phase) or a **message**. A transition without a target is internal: it runs its actions without leaving the state, so the state's other timers keep running.
- Rates draw from each agent's own PCG32 substream `(seed, agentId, "abm")`, so adding an agent never shifts another's draws.
- Environments: none (fully mixed), continuous 2D (neighbours within a radius), grid (Moore or von Neumann, optionally wrapped) and networks (complete, ring lattice, Erdős–Rényi random, Watts–Strogatz small world, Barabási–Albert scale free), built from the environment substream.
- Fixtures: an SIR agent model whose mean final size matches the deterministic mean-field limit within its confidence interval (Kurtz, _J. Appl. Probab._ 7, 1970: density-dependent jump processes converge to the ODE as `n` grows), and Schelling's segregation model (Schelling, _J. Math. Sociol._ 1(2), 1971) reaching full satisfaction with strong segregation.

## Wiring the DES engine

`packages/hybrid` joins the project's process model to an SD model, an agent model or both. The engine's only change is an opt-in seam (`packages/engine/src/coupling.ts`): `createCoupledSimulation` returns a simulation that reports its next event time, runs one instant (`runThrough`), reads occupancy, and creates arrivals at **driven** sources on demand (`inject`). A driven source never schedules its own arrivals. A sink reports each leaving entity and the entities batched into it (`onLeave`). Without a coupling the engine runs exactly as before, and `packages/hybrid/test/hybrid.test.ts` checks that a process model on the hybrid clock gives bit-identical results.

At each instant `t` the hybrid calendar runs, in order:

1. the engine's own events at `t`;
2. driven arrivals due at `t`, then the engine again;
3. the agents' timers, messages and conditions.

It repeats these steps while any part still has work at `t`, up to 1000 rounds, after which it reports a `livelock`. Driven arrivals at `t` enter after the engine's departures at `t`; ties are rare because arrival times are continuous draws.

Couplings (`HybridModel.couplings`):

- **arrivals**: an SD variable is the rate of a source, in entities per SD time unit. Over each SD step `[t, t + h)` the rate is held at its value at `t` and arrivals are Poisson at that rate, drawn from the substream `(seed, source, "sd-arrivals")`. Expected arrivals are therefore `Σ λ(t_k)·h`, the left Riemann sum of `∫λ`, which converges to it as `h` shrinks. A fixture checks this sum by hand at 220 (the integral would be 240).
- **measure**: at each SD step boundary, the system WIP, one object's occupancy, or the completions per time unit over the step that ended sets an SD parameter. The value is the left limit, before that instant's events.
- **capacity**: an SD variable sets the slots of a processor or the units of a resource pool. At each SD step boundary `t` the value at `t` is rounded half to even and kept within 1 to 10,000, and it takes effect at `t` as an event in the failure and shift phase (after that instant's departures, before its arrivals). More capacity is used in that instant: waiting entities start, waiting claims are granted. Less capacity never interrupts work: every slot or unit in service keeps its entity until the work ends (and, for a pool, until the holder releases it); it is then retired instead of freed, and nothing starts until fewer than the new count are in use. This is the same rule as a shift ending. A shift that puts its own count on duty keeps that count; otherwise the pool has the coupled count while on shift. For a pool whose units walk (movement), added units start idle at home; a drop retires idle units at once, those at home first, and each unit still owed is retired as it comes free: where it finishes if it stays there, or when it has walked home (the walk home still counts as in use). Fixture: the walking cases in `packages/engine/test/capacity.test.ts`. Utilization then divides busy unit-time by the unit-time the object had, and its `capacity` is the most units it had. Fixtures: `packages/engine/test/capacity.test.ts` (3 slots or units, dropped to 1 while all three are busy: all three finish, then one starts; raised to 2: a second starts in that instant) and `packages/hybrid/test/capacity.test.ts` (a constant variable matches a fixed capacity, rounding, a step change at minute 30).
- **agentSource**: agents' `release` actions create entities at the source. The releasing agent owns each entity, and when the entity leaves through a sink the agent receives its `onComplete` or `onScrap` message in the same instant. An entity batched into another stays owned; one that is split hands no ownership to its parts.

Movement couplings join what the project draws for people and vehicles (`layout.json` `movement`, docs/movement-models.md) to the process. The pedestrian space and the road network each become a fixed-step part (50 ms and 100 ms by default; the run must be a whole number of steps), built only when a coupling names them, so a drawing nothing links to leaves the run unchanged. What a step sees happens at the boundary the step ends on; what the process does lands on the held movement state and moves from the next step (`packages/hybrid/src/movement.ts`):

- **walkerService**: a walker who reaches a server of a drawn service area becomes an entity at a driven source, at that boundary. It stands at the server, whatever the area's own service time, until the entity leaves through a sink (completed or scrapped), so the process (a Seize of a resource pool, a delay, a Release) decides how long service takes and who gives it.
- **walkerStaff**: the resource pool starts with no units; each walker from the drawn source who reaches the exit at the end of its route adds one at that boundary, as a capacity change in the failure and shift phase. A pool may have zero units; utilization then divides by the unit-time it had.
- **vehicleArrivals**: each vehicle that leaves the road network at the end of the road (the last road of its route) becomes an entity at a driven source, at that boundary.
- **vehicleDepartures**: each entity that leaves through the sink sends a vehicle from the drawn vehicle source, which makes no arrivals of its own. The vehicle waits at the source from the last boundary and enters at the next step, as an arrival would.

Fixtures (`packages/hybrid/test/movement.test.ts`), worked by hand: lorries at a steady 10 m/s on 110 m roads, one a minute, reach a dock 10 s after they are sent (60 in an hour) and the eleven unloaded at 5 minutes each leave 10 s after unloading (71 vehicles in all); three walkers served by one clerk for 30 s through Seize, Delay and Release give 90 busy unit-seconds though the desk has two servers; two walkers staffing a pool give it `(600 − t₁) + (600 − t₂)` unit-seconds over a 10-minute run, with `t₁ + t₂` twice their mean trip.

Bundled samples (`packages/fixtures/samples`, served by `sample.model`) double as reference fixtures in `packages/fixtures/test/model-samples.test.ts`: Bass adoption against its closed form, the SIR stock-and-flow model against the final-size equation, the SIR agents against it within their confidence interval, Schelling segregation, and the demand-line hybrid, whose driven orders match the market's integrated ordering rate within Poisson error.

Not yet coupled: SD values read by agent conditions.

## Where it is edited

Both parts live in the project's `dynamics.json` (docs/project-format.md) and are edited on the Dynamics tab (stock-and-flow and statechart canvases, time plots) or with `dynamics.apply`; `hybrid.run` runs the stored model when none is passed. With `track: true` (the Dynamics tab asks for it) the first run also returns every agent's position and state at each sample time, recorded like a movement track (`TrackLog`); Layout and 3D play it back as one instanced marker per agent, coloured by state. The agents' space (grid cells, continuous units, or a square lattice when the environment has no positions) is scaled to fit the floor: it shows where agents are relative to each other, not where they stand in the plant. Movement couplings are set from the Properties of the drawn item they hang on (a service area, a walker source, a road where routes end, a vehicle source), each change one `set_couplings`.
