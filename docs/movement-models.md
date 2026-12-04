# Movement models: pedestrians and road traffic

`@torvel/pedestrian` and `@torvel/traffic` move agents in continuous space on a fixed time step. Both are clean-room implementations of published models; every parameter below comes from the cited paper or from a calibration documented here. Agents reach them through `pedestrian.run`, `pedestrian.fundamental_diagram` and `traffic.run` (skill `skills/torvel-movement`).

## Choices

| Need               | Chosen                                                                                                                                     | Considered                                                                                                                                                                                     | Why                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Walker interaction | Social force, circular specification with anisotropy (Helbing and Molnár 1995; Helbing, Farkas and Vicsek 2000)                            | ORCA (van den Berg et al. 2011), optimal steps (Seitz and Köster 2012), floor-field cellular automata (Burstedde et al. 2001), collision-free speed model (Tordeux, Chraibi and Seyfried 2016) | The most validated continuous model, with closed forms to test against (Kretz et al. 2015); forces are sums of exp and sqrt only, so a step is deterministic everywhere. ORCA needs a linear program per agent and reproduces bottleneck flow poorly without tuning; optimal steps costs a local search per agent; cellular automata quantise space at 0.4 m, too coarse for counters and doors. |
| Walker routing     | Floor field: 8-connected Dijkstra distance to each target over a walkable grid (Kirchner and Schadschneider 2002), steered by its gradient | Visibility graph                                                                                                                                                                               | Handles any wall layout with one field per area, no corner cutting through walls, and costs one lookup per walker per step.                                                                                                                                                                                                                                                                      |
| Car-following      | Intelligent Driver Model (Treiber, Hennecke and Helbing 2000), ballistic update (Treiber and Kanagaraj 2015)                               | Gipps, Krauss                                                                                                                                                                                  | Collision-free, few parameters with physical meaning, known equilibrium and stability results; δ = 4 is two multiplications.                                                                                                                                                                                                                                                                     |
| Lane change        | MOBIL (Kesting, Treiber and Helbing 2007) with a route bias                                                                                | Gipps lane change                                                                                                                                                                              | Uses the same IDM accelerations, has one politeness parameter and a safety criterion.                                                                                                                                                                                                                                                                                                            |
| Junctions          | Signals with amber decision (stop if v²/2b fits), yield and stop lines with critical-gap acceptance                                        | Conflict-area models                                                                                                                                                                           | Matches how capacity manuals describe priority junctions; inputs are the familiar critical gap.                                                                                                                                                                                                                                                                                                  |

## Parameters

Social force (`DEFAULT_SOCIAL_FORCE`): relaxation τ = 0.35 s, repulsion A = 2.5 m/s², range B = 0.35 m, anisotropy λ = 0.2, walls A = 2 m/s² and B = 0.05 m, body contact k = 120 s⁻², interaction cutoff 2 m, speed cap 1.3 v₀. Free speeds are normal with mean 1.34 m/s and sd 0.26 m/s clipped to ±2 sd (Weidmann 1993), body radius uniform 0.20–0.25 m. Step 50 ms.

Calibration: Helbing's original values (τ = 0.5 s, A = 2.1, B = 0.3) undershoot laboratory bottleneck flow by about 40 %. A sweep over τ, A, B and λ traded the Weidmann speed-density curve (planning data from many field counts) against the Jülich bottleneck runs (Seyfried et al. 2009, a controlled laboratory group walking faster and denser). The chosen point keeps the corridor speeds within 0.15 m/s of Weidmann and bottleneck flow 6–20 % under the laboratory values; no single parameter set in the sweep met both within 5 %, a known inconsistency between the two data sets.

IDM defaults per vehicle type: car length 5 m, v₀ 15 m/s, T 1.0 s, s₀ 2 m, a 1.5 m/s², b 1.5 m/s²; truck 12 m, 12 m/s, 1.5 s, 3 m, 0.6 m/s², 1.2 m/s². These are the city values of Treiber and Kesting (2013) with the car's a raised from 1.0 to 1.5 m/s² so that queue discharge reproduces the Highway Capacity Manual base saturation flow (1,831 against 1,900 vehicles per hour per lane; 1,570 with a = 1.0). MOBIL: politeness 0.2, threshold 0.1 m/s², safe braking 4 m/s², one decision per driver per second, 3 s between changes. Step 100 ms.

## Validation

Every row is a test in `packages/pedestrian/test` or `packages/traffic/test`.

| Check                                                       | Reference                                                                                       | Result                                                                                                   |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Single file in a loop                                       | Closed-form steady speed of the circular social force (Kretz et al. 2015)                       | Equal to 9 digits                                                                                        |
| Lone walker, 20 m                                           | 20/v₀ + τ relaxation lag                                                                        | Within one step                                                                                          |
| Speed against density, 3 m corridor, 0.5–3.5 m⁻², two seeds | Weidmann (1993)                                                                                 | Max deviation 0.15 m/s (bound 0.2), RMSE 0.10 m/s; flow peaks inside the range at 1.51 m⁻¹s⁻¹ near 2 m⁻² |
| Bottleneck, 60 walkers, widths 0.8, 1.0, 1.2 m              | Seyfried et al. (2009) Table 2: 1.61, 1.86, 1.91 m⁻¹s⁻¹                                         | 1.51, 1.49, 1.56 (bound ±25 %); flow grows with width; all 60 pass                                       |
| One-server desk, Poisson 120/h, 20 s service                | M/D/1 mean wait 20 s                                                                            | 19.8–21.0 s over three seeds (skill example)                                                             |
| Free acceleration 0–100 km/h, Table I parameters            | Closed form (v₀/a)·½(artanh r + arctan r) = 43.2 s; the paper says "about 45 s"                 | Within 0.02 s of the closed form                                                                         |
| Platoon behind a slower leader                              | Equilibrium gap (s₀ + vT)/√(1 − (v/v₀)⁴)                                                        | Within 1 % for every follower                                                                            |
| String stability, Table I                                   | Linear criterion (Wilson and Ward 2011): unstable congested, stable free; the paper's statement | Criterion sign matches; a disturbance grows 2.2× from follower 10 to 60 at 5 m/s and dies out at 30 m/s  |
| Queue discharge at a signal                                 | HCM base saturation flow 1,900 /h/ln                                                            | 1,831 /h (bound ±10 %)                                                                                   |
| Signal at 600 /h, 68 s cycle                                | Webster (1958) delay ≈ 17 s                                                                     | Mean trip 70–72 s against a 52 s free run                                                                |
| Yield line                                                  | Critical gap 5 s                                                                                | Waits out 4 s gaps; enters 14 s gaps                                                                     |
| Determinism                                                 | Same seed                                                                                       | SHA-256 of the track log identical; another seed differs                                                 |

Only published summary values are used (table entries, curve formulas); no experimental data set is copied into the repository.

## Determinism

No trigonometry is needed: both models use + − × ÷ and `Math.sqrt` (all exactly rounded by IEEE 754 and ECMAScript), plus `DetMath.exp` and `DetMath.log` from `@torvel/engine`, a fixed-operation port of fdlibm (about 9 ns against 3 ns for `Math.exp`, under 1 % of a step). JavaScript never contracts a·b + c into a fused multiply-add, so no fixed-point arithmetic is needed. Updates are synchronous and iterate in a fixed order (cell then slot for walkers, lane then position for vehicles); the spatial hash is a counting sort. Track positions are integer millimetres. `scripts/check-layers.mjs` rejects `Math.exp`, `Math.sin` and the other platform-dependent functions in core packages.

## Performance

One core, M-series laptop, Node 24: 5,000 walkers at about 2 m⁻² take about 7 ms per 50 ms step (seven times real time); 2,000 vehicles on eight signalised three-lane arterials take about 0.8 ms per 100 ms step. Walkers use a uniform grid hash with cells no smaller than the 2 m cutoff; vehicles find leaders by binary search in per-lane arrays sorted by position. The heavy test lane (`packages/fixtures/vitest.config.ts`) fails at 50 ms and 20 ms per step.

## The stepper seam

Both simulations implement `FixedStepModel` (`packages/contracts/src/stepping.ts`): `stepMs`, `nowMs` and `step()`, with `advanceTo(model, untilMs)`. `packages/stepper` interleaves them with the event engine through this interface: `step()` runs at each multiple of `stepMs` in the step phase of the (time, phase, sequence) order, and events that read positions see the state after the last whole step (`packages/hybrid/src/movement.ts`). `TrackRecorder` and `placeTracksAt` (`packages/contracts/src/track.ts`) give the 3D view keyframes with exact linear interpolation, so seeking equals playing.

## In the workspace

A project draws its movement in `layout.json` under `movement` (`pedestrians`, `traffic`), edited with `model.apply` ops `set_pedestrian_space` and `set_road_network`, one undo step each. On Layout the Draw menu has a tool per item: walls and roads are clicked corner by corner, areas and walker sources are dragged rectangles, counters are dragged lines, and a signal or vehicle source is placed by clicking a road (code in `apps/web/src/workspace/movement/`). A road drawn from near the end of another joins it with a turn; a signal gives each approach at its junction a phase. Properties edits each item: area kind, servers, line direction and service time; arrival rate and route; lanes, speed limit and end control; and a signal's phase plan (green time per phase, which approaches it serves, amber, all-red, offset). `movement.run` plays back on Layout and in 3D with the same scene (`MovementScene`): instanced walkers and vehicles placed with `placeTracksAt`, signal heads lit by `signalLight`, and the time-averaged density grid on the floor. The samples `shift-change` and `site-entrance` draw both.

## Links to the process model

Walkers and vehicles join the process on the hybrid clock through movement couplings in `dynamics.json` (docs/hybrid-time.md): a walker at a service area becomes an entity that seizes a process resource and stands until it leaves; walkers arriving for a shift become a pool's units; vehicles leaving the road network become entities at a source, and entities leaving a sink drive away. `hybrid.run` runs them. On Layout, the Properties of a service area, a walker source, a road where routes end or a vehicle source set its link.

## Still needed

- Data: lane-specific turn movements with conflict areas inside junctions, roundabouts, pedestrian crossings shared by both models, validation of counter-flow and crossing streams.
- Drawing: moving or reshaping a drawn item after it is placed (today it is redrawn), stops and detectors on roads, and picking in the 3D view.

## References

- Burstedde, C., Klauck, K., Schadschneider, A. and Zittartz, J. (2001). Simulation of pedestrian dynamics using a two-dimensional cellular automaton. Physica A 295, 507–525.
- Helbing, D., Farkas, I. and Vicsek, T. (2000). Simulating dynamical features of escape panic. Nature 407, 487–490.
- Helbing, D. and Molnár, P. (1995). Social force model for pedestrian dynamics. Physical Review E 51, 4282–4286.
- Kesting, A., Treiber, M. and Helbing, D. (2007). General lane-changing model MOBIL for car-following models. Transportation Research Record 1999, 86–94.
- Kirchner, A. and Schadschneider, A. (2002). Simulation of evacuation processes using a bionics-inspired cellular automaton model for pedestrian dynamics. Physica A 312, 260–276.
- Kretz, T. et al. (2015). On the social force model: closed-form single-file speeds and Weidmann's speed-density relation. arXiv:1512.01426 (description, not the paper's title).
- Seitz, M. J. and Köster, G. (2012). Natural discretization of pedestrian movement in continuous space. Physical Review E 86, 046108.
- Seyfried, A. et al. (2009). New insights into pedestrian flow through bottlenecks. Transportation Science 43, 395–406. arXiv:physics/0702004.
- Tordeux, A., Chraibi, M. and Seyfried, A. (2016). Collision-free speed model for pedestrian dynamics. Traffic and Granular Flow '15, Springer.
- Transportation Research Board. Highway Capacity Manual, 6th edition (2016): base saturation flow, critical gaps.
- Treiber, M., Hennecke, A. and Helbing, D. (2000). Congested traffic states in empirical observations and microscopic simulations. Physical Review E 62, 1805–1824. arXiv:cond-mat/0002177.
- Treiber, M. and Kanagaraj, V. (2015). Comparing numerical integration schemes for time-continuous car-following models. Physica A 419, 183–195. arXiv:1403.4881.
- Treiber, M. and Kesting, A. (2013). Traffic Flow Dynamics. Springer.
- van den Berg, J., Guy, S. J., Lin, M. and Manocha, D. (2011). Reciprocal n-body collision avoidance. Robotics Research, Springer STAR 70, 3–19.
- Webster, F. V. (1958). Traffic signal settings. Road Research Technical Paper 39, HMSO.
- Weidmann, U. (1993). Transporttechnik der Fussgänger. Schriftenreihe des IVT 90, ETH Zürich.
- Wilson, R. E. and Ward, J. A. (2011). Car-following models: fifty years of linear stability analysis. Transportation Planning and Technology 34, 3–18.
- Zhang, J. et al. (2011). Transitions in pedestrian fundamental diagrams of straight corridors and T-junctions. Journal of Statistical Mechanics P06004. arXiv:1102.4766.
