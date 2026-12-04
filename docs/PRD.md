# Torvel

**Product requirements document — v0.1**  
**Working name:** Torvel  
**Tagline:** Run it before you build it.  
**Status:** Proposed; requirements and thresholds subject to validation  
**Scope:** Initial public release of an open-source industrial simulation workbench

---

## 1. Product purpose

Torvel helps engineers and operations teams design, test and improve physical operations before making expensive changes in the real world. It combines visual process modeling, animated 2D/3D facility layouts, discrete-event simulation, statistical experiments and a programmable interface in one local-first application.

**Value proposition:** Build a model of an operation, simulate its behavior, understand what limits performance, and compare improvements using reproducible evidence. Humans and AI agents operate the same modeling and simulation capabilities.

### Problem

Industrial teams must make decisions about equipment, staffing, material movement, capacity and layouts under uncertainty. Spreadsheets may hide interactions between queues, resource contention, variability and downtime. Physical trials can be costly or disruptive. Existing commercial simulators offer substantial capabilities, but access, workflow complexity and integration may be barriers for smaller teams and developers. Open-source simulators already exist; an open license alone is not enough to differentiate Torvel.

### Product position

The initial focus is **discrete-event simulation (DES) for factories and warehouses**, not general-purpose multiphysics or every simulation paradigm. Long-term, the product can expand toward supply chains, logistics networks, service systems and operational digital twins.

Comparable products include AnyLogic (multiple simulation paradigms and experiments), FlexSim (3D material handling and process modeling), Siemens Plant Simulation, and JaamSim (open-source visual DES). Torvel's proposed differentiators are local ownership, accessible visual editing, a unified 2D/3D model, first-class automation, versionable projects and a transparent, independently verifiable engine. These are hypotheses to validate, not claims that competitors lack these capabilities.

### Objectives, in priority order

| ID  | Objective                                  | Proposed measure of success                                                                                                                                                                         |
| --- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1  | Trust the simulation                       | All published deterministic reference fixtures pass; stochastic reference results meet their documented statistical tolerances.                                                                     |
| O2  | Make modeling accessible                   | At least 8 of 10 representative first-time engineering users complete the core baseline-and-alternative task within 30 minutes without facilitator assistance.                                      |
| O3  | Enable evidence-based decisions            | Users can compare scenarios with replicated estimates, uncertainty, assumptions and traceable inputs; at least 8 of 10 pilot users correctly explain the trade-off in a supplied decision exercise. |
| O4  | Make automation a first-class workflow     | A headless agent can create, validate, simulate, compare and export the reference model using public commands only; results match the UI for the same configuration.                                |
| O5  | Preserve data ownership and responsiveness | Core workflows work offline; projects reopen faithfully; reference performance and recovery criteria pass on documented hardware.                                                                   |

Measures are proposed acceptance targets, not achieved benchmarks. Validate the target population, difficulty of tasks and thresholds with users before treating them as release commitments.

## 2. Users, goals and tasks

| Persona                                   | Goal                                              | Core tasks                                                                                                                                                 |
| ----------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Industrial/process engineer — primary     | Improve a production line without interrupting it | Model stations and buffers, enter cycle-time distributions, configure shifts and failures, identify bottlenecks, compare equipment and staffing scenarios. |
| Warehouse/automation engineer — secondary | Evaluate material flow and capacity               | Lay out receiving, storage, transport paths, picking and packing; model travel times, queues and labor contention; compare routing and capacity.           |
| Simulation analyst/developer — secondary  | Build, test and automate trustworthy models       | Define parameterized models, run experiments, inspect traces, integrate CLI/MCP with existing tooling, share reproducible files.                           |
| Operations manager — stakeholder          | Make an informed investment decision              | Review animated behavior and KPI comparisons, inspect assumptions and uncertainty, export a decision-ready report.                                         |

The initial economic buyer, if a commercial offering is introduced, is a manufacturing or logistics engineering leader. Educators and students are useful early adopters, but educational needs must not displace the core engineering workflow. Personas and buyer assumptions require discovery interviews.

## 3. Key usage scenarios

### S1 — Production-line redesign

An engineer starts from a sample line or empty project. They add an arrival source, cutting machine, assembly station, inspection station, buffers and an exit. They configure times, capacities, operators and a working calendar, validate the model, and observe it in an animated layout. They establish baseline output and queue behavior, duplicate the scenario, change the assembly capacity and compare repeated runs with the original. The engineer exports assumptions, throughput, utilization, lead time and uncertainty.

Success: the user identifies where the line is constrained and can compare an investment against a stated objective without rebuilding the entire model.

### S2 — Warehouse material flow

An engineer places receiving and packing areas, storage buffers and transport paths. They import order arrivals, define labor availability and travel speeds, and configure routing. They observe congestion represented by finite resources and path capacity, then compare staffing or routing policies. A supervisor can inspect the same model and results without changing the baseline.

Success: the user can evaluate an explicit operational scenario. Initial transport is an abstraction, not validated physical vehicle dynamics or collision avoidance.

### S3 — Agent-assisted analysis

A user connects a coding agent through local MCP and asks it to test whether an additional operator improves output. The agent inspects the project, proposes a scenario diff and identifies missing inputs. With authorized access it creates a separate scenario, runs replications with recorded seeds, retrieves results and summarizes trade-offs. The user can inspect the edited model, reproduce the runs and undo approved model changes.

Success: automation produces editable models and verifiable results, not screenshots or unsupported AI estimates.

### S4 — Reproducible review

An analyst shares a project and a run manifest with a colleague. The colleague opens the project on a supported platform, reproduces the scenario under the recorded engine version and settings, and sees the same deterministic outputs. If an engine or schema version differs, the application identifies the difference instead of silently claiming equivalence.

## 4. Scope and priorities

**P0:** Required for the initial public release. Every P0 must support the product objectives and pass its acceptance test.  
**P1:** High-value enhancements that do not block release.  
**P2:** Future exploration. These priorities express scope, not dates or delivery estimates.

### P0 requirements — ranked

| ID  | Requirement and expected behavior                                                                                                                                                                                                         | Acceptance                                                                                                                                                | Objectives |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| R01 | **Authoritative DES engine.** Advance a virtual clock through ordered events independent of animation. Implement finite-capacity queues, processing, arrivals, departures, resource allocation, routing and blocking.                     | Hand-calculated fixtures, conservation checks, simultaneous-event cases and termination tests pass.                                                       | O1, O4     |
| R02 | **Visual model editor.** Add, connect, move, duplicate, configure and delete objects in a 2D flow canvas; support selection, search, inspector, keyboard actions and undo/redo.                                                           | Build and modify the reference line without code; invalid changes are explained; undo/redo restores the exact semantic model.                             | O2, O4     |
| R03 | **Operational object library.** Provide source, sink, queue/buffer, processor, shared resource pool, routing decision, batch/split, delay, transport link and storage buffer. Support entity types and attributes.                        | Each object has a documented behavioral contract and test fixture; users can construct both S1 and S2 with built-ins.                                     | O1, O2     |
| R04 | **Parameters and variability.** Support explicit units, constant and stochastic durations, finite capacities, schedules, simple downtime/repair, routing rules and empirical data.                                                        | Invalid values, incompatible units and unsupported distributions are rejected; parameter edits do not mutate the baseline.                                | O1, O2, O3 |
| R05 | **2D/3D facility visualization.** Maintain a top-down spatial layout and an interactive 3D view of the same objects and run. Users can pan, zoom, orbit, place equipment, inspect states and watch flow.                                  | Switching views preserves model IDs, selection and run clock; replay shows the same entity state; layout-only edits do not silently change process logic. | O2, O3     |
| R06 | **Execution controls.** Start, pause, resume, step to the next event, reset, adjust playback speed, run to a horizon and run headless.                                                                                                    | All controls have defined state transitions; changing playback speed or disabling graphics leaves results unchanged.                                      | O1, O2, O4 |
| R07 | **Metrics and diagnostics.** Display throughput, cycle/lead time, WIP, queue length, waiting time, resource utilization, blocked/starved/down states and configured costs. Show how each metric is calculated.                            | Dashboard totals match event traces; metrics distinguish time-weighted and per-entity statistics; empty/undefined metrics are explicit.                   | O1, O3     |
| R08 | **Experiments.** Save baseline and alternative scenarios, vary parameters, run independent replications and bounded grid searches, compare objectives and constraints, and export results.                                                | A scenario can be rerun with the recorded seed list and manifest; paired comparisons use appropriate uncertainty; infeasible candidates are flagged.      | O1, O3, O4 |
| R09 | **Public commands, CLI and MCP.** Expose model reads, validated edits, runs, cancellation, result retrieval and export through typed commands shared with the GUI.                                                                        | Script and UI produce equivalent models and outputs; agent edits are auditable, scoped and undoable; no LLM is required to use the engine.                | O1, O4, O5 |
| R10 | **Projects and interoperability.** Create, open, save, autosave and recover versioned local projects. Support CSV import/export, JSON model files and glTF/GLB visual assets.                                                             | Reopen on supported OSs with preserved IDs, units and settings; malformed files fail safely; exports include run provenance.                              | O2, O3, O5 |
| R11 | **Onboarding and reporting.** Include sample production line and warehouse projects, contextual help, an assumption register, validation guidance and shareable scenario reports.                                                         | A new user can complete S1 without relying on undocumented features; reports contain inputs, run configuration, uncertainty and limitations.              | O2, O3     |
| R12 | **Desktop reliability and security.** Install and run on macOS, Windows and Linux with no mandatory account or network connection for core workflows. Provide safe file access, cancellation, recoverable errors and support diagnostics. | Offline smoke tests and crash-recovery tests pass; renderer has no unrestricted Node access; remote access is disabled by default.                        | O4, O5     |

### P1 — high-value enhancements, in priority order

1. Richer manufacturing libraries: setup/changeover matrices, rework and scrap, shift-break policies, machine groups and maintenance calendars beyond basic downtime.
2. Advanced material handling: accumulating conveyors, intersections, vehicle dispatch, AGV/AMR and forklift abstractions, capacity-constrained navigation and more detailed warehouse inventory/order fulfillment.
3. Advanced experimentation: random search, sensitivity analysis, multi-objective Pareto comparisons, constraint-aware heuristics and confidence-based replication selection.
4. Browser-hosted client connected to an explicitly authorized local or remote server; browser UI shares the desktop renderer. Authenticated remote access, if shipped, must meet the same permission and data controls.
5. Reusable templates and component libraries, floor-plan image import, richer asset catalog, model annotations and report customization.
6. Optional in-app, bring-your-own-model agent UI; project-scoped tool calls and editable plans. External MCP clients are the P0 integration; a proprietary AI subscription is not required.
7. Trusted extensions via a documented, versioned plugin API; sandbox and capability model reviewed before supporting third-party executable plugins.

### Staged goal: capability parity with AnyLogic

Decided 2026-12-03, replacing the earlier P2 non-goal. Torvel aims for the full capability set of AnyLogic (process modeling, resources, material handling, space markup, pedestrian, rail, road traffic, fluid, system dynamics, agent-based modeling, GIS, data, analysis, experiments, extensibility and distribution) in staged waves, each with a behavioural contract, hand-calculated fixtures, CLI and MCP coverage and updated skills. Parity means capability built clean-room in Torvel's own terms, not imitation of AnyLogic's text, blocks, samples or file formats ([CLEAN-ROOM.md](CLEAN-ROOM.md)). The capability matrix and wave plan are in [PARITY.md](PARITY.md); its waves subsume P1 items 1–3, 5 and 7.

### P2 / non-goals for the initial release

- Photorealistic rendering, robot kinematics, rigid-body physics, CFD, FEA or PLC/controller emulation. These stay non-goals under the parity goal.
- Live control of machinery, safety-critical automation, real-time digital twin synchronization or claims of operational safety certification.
- Enterprise collaboration, SaaS tenancy, mobile apps, extensive CAD conversion or import of proprietary FlexSim/AnyLogic models.
- Autonomous real-world purchasing, facility changes or optimization actions. Torvel is decision support, not an operational controller.

## 5. Product behavior and UX

### Workspace

A desktop engineering workbench with a restrained industrial design: project explorer and component library on the left, central workspace, properties inspector on the right, and a collapsible run/diagnostic panel below. The central workspace switches among **Process**, **Layout**, **3D**, **Experiments** and **Results**. A command palette provides searchable actions. The visual direction is dark graphite, precise typography, crisp geometry and sparse accent colors; accessible light and dark modes are supported.

The process graph describes logical routing. The spatial layout describes geometry, floor coordinates and optional distance-based transport. Logical connections may exist without paths; when transport depends on geometry, the user explicitly binds it to a path and previews the computed travel time. Moving a machine must not change processing logic or implicit distances without showing the change. Object IDs bind the views, properties, command API and runtime events.

### Authoring and validation

The project explorer shows model objects and named scenarios. The inspector exposes dimensions, capacity, timing, routes, resource needs, schedules and visual settings, with units and explanations. Users can add comments and mark assumptions as measured, imported, estimated or unknown. Validation lists errors and warnings with navigation to their sources; errors prevent runs, warnings require acknowledgment where appropriate.

### Simulation and playback

States: ready, running, paused, completed, cancelled, failed. Each run uses an immutable snapshot of the selected scenario. Editing the project creates a new revision; it cannot mutate an active run. Start, pause/resume, event step, reset and cancellation must be predictable. Animated playback interpolates between authoritative runtime states; interpolation never affects model timing. Headless runs skip the renderer. Recorded traces are optional, bounded, and carry an explicit completeness indicator if sampled or truncated. Full seeking is only available over a complete trace or a verified deterministic replay.

### Experiment and results workspace

A user defines a baseline, candidate scenarios, run horizon, warm-up, replication count, seed policy, objectives and constraints. Display progress, errors and cancellation for each run. Results include per-replication values, mean, sample variation, confidence intervals when valid, and baseline differences. For paired comparisons, calculate intervals from paired differences. For quantiles, clearly identify the sample and aggregation method. Never label a best observed candidate as a proven global optimum. Preserve the candidate's assumptions and parameter diff.

## 6. Simulation semantics and correctness contract

- **Clock:** virtual time with documented integer tick resolution, units and rounding; reject invalid or unrepresentable durations. End-of-horizon handling is explicit: process events with timestamp strictly less than the horizon, and use the same boundary in reported metrics.
- **Ordering:** priority queue ordered by simulation time, documented event phase and monotonic sequence. Define resource release, arrival, routing and dispatch order, including simultaneous events; test it rather than relying on JavaScript scheduling. Bound zero-duration event cycles and report livelock.
- **Randomness:** versioned, seeded PRNG; deterministic substreams by stable model object/purpose and replication. Record seeds and algorithm identifiers. Shared seed schedules for matched scenario comparisons do not imply perfectly aligned random draws when behavior changes; document pairing assumptions.
- **Resources:** capacity is finite unless explicitly unbounded. Default FIFO queues, with supported priority routing clearly defined. Resource acquisition is atomic for multi-resource requests; resources release according to explicit rules. A completed item blocked by a full downstream buffer retains its occupied processing slot until transfer. Deadlocks and starvation must be diagnosable; legitimate idle periods are not automatically failures.
- **Variability:** initial distributions include constant, uniform, triangular, exponential, lognormal, Erlang and empirical sampling, with parameter validation and documented units. Initial failure/repair behavior specifies whether failures preempt work and how remaining time is handled. No undocumented clipping of negative durations.
- **Accounting:** each entity has a stable identity and state; arrivals, completions, in-system population and explicit scrap/split/batch transformations reconcile. Track time-weighted WIP, queue lengths, utilization and resource-state durations over the observation window. Distinguish completed-entity cycle-time cohorts and unfinished entities at the horizon. Define the utilization denominator (scheduled available capacity vs. calendar time); report both where appropriate.
- **Statistics:** distinguish terminating and steady-state studies. Let users configure warm-up and measurement windows. Independent replications support confidence intervals for means, with insufficient-sample warnings and limitations disclosed; steady-state assumptions are not automatically guaranteed. Use validation fixtures, event traces, analytic queueing results and independently implemented reference models. A plausible-looking animation is not evidence of simulation accuracy.
- **Run provenance:** store normalized model revision/hash, schema and engine versions, seed policy and values, time settings, parameters, execution status and metric definitions. Promise repeatability for supported versions/platforms only after conformance tests; document tolerance for floating-point outputs.

## 7. Technical direction (implementation guidance)

The user-selected direction is the **T3 Code desktop stack**, not Rust. The simulation engine is TypeScript-first and independent of Electron and Three.js. Rendering performance and numerical correctness are separate concerns; benchmark before introducing native code.

### Stack

| Layer                          | Proposed choice                                                                                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Desktop shell                  | Electron; electron-builder for packaging                                                                                                                     |
| Frontend                       | React, TypeScript, Vite/Vite+, Tailwind CSS, Base UI/shadcn-style components, Lucide icons                                                                   |
| Navigation and UI state        | TanStack Router, Zustand; keep authoritative model state on the server                                                                                       |
| Server                         | Node.js + TypeScript, Effect for typed service boundaries and resource lifecycle, local authenticated WebSocket/HTTP transport                               |
| Shared contracts               | Effect Schema or an agreed schema system; JSON Schema for external commands and project schemas                                                              |
| 3D and top-down spatial layout | Three.js + React Three Fiber (proposed adapter), orthographic and perspective cameras, instanced repeated assets, renderer-independent scene projection      |
| Logical 2D process graph       | React Flow (@xyflow/react) proposed; SVG/canvas alternatives if profiling warrants                                                                           |
| Simulation                     | Pure TypeScript discrete-event engine, binary heap or equivalent event queue, versioned PRNG, Node worker threads for bounded parallel experiments           |
| Persistence                    | Versioned JSON project documents and assets; SQLite for local app metadata and indexed run summaries; avoid making a hidden database the sole project format |
| Analytics                      | React-compatible charting library, e.g. Apache ECharts; CSV/JSON and printable HTML reports                                                                  |
| Tooling                        | pnpm workspace, Vite/Vite+ tooling, Vitest, Playwright, CI across desktop OSs                                                                                |
| Automation                     | CLI and official MCP TypeScript SDK; shared command registry, stdio transport for local agents                                                               |

Electron, React, TypeScript, Node, WebSockets, Effect, pnpm, Vite+, Tailwind, TanStack Router and Zustand reflect the inspected T3 Code repository. Three.js, React Three Fiber, React Flow, analytics, file format and worker design are Torvel-specific recommendations, not claims about T3 Code dependencies. Exact dependency versions and compatibility are implementation decisions to validate. Do not copy unrelated auth, coding-agent, mobile or remote-connect features from T3 Code.

### System boundaries

```mermaid
flowchart TD
  UI[React workspace / Electron renderer] --> C[Typed command and query contracts]
  CLI[Headless CLI] --> C
  MCP[Local MCP server] --> C
  C --> S[Node.js application services]
  S --> P[Project files and local metadata]
  S --> W[Worker pool]
  W --> E[Deterministic TypeScript DES engine]
  E --> R[Metrics and event traces]
  R --> S
  S --> V[Throttled state snapshots / events]
  V --> UI
  UI --> G[Three.js spatial renderer and 2D flow canvas]
```

Use narrow typed IPC for privileged desktop functions. The local server handles authoritative model revisions and session access. Commands execute transactions with expected revision IDs to avoid lost updates. Worker threads operate on immutable model snapshots. Use incremental snapshots and bounded buffers; do not stream every event to the renderer. UI animation uses simulation timestamps and requestAnimationFrame, not wall-clock scheduling in the engine. Render repeated entities with instancing and culling; release GPU resources when scenes change. With the display off, the engine must produce identical results.

### Proposed workspace structure

```text
apps/
  desktop/       Electron main, preload, packaging
  web/           React workspace and visual editor
  server/        Local application server, run orchestration
  cli/           Headless command-line interface
  mcp/           MCP transport and permissions
packages/
  contracts/     Commands, model schema, events, wire types
  engine/        Virtual clock, event queue, RNG, resources
  model/         Domain objects, validation, revisions
  commands/      Transactional command handlers and history
  experiments/   Replications, search, statistical summaries
  renderer/      Three.js scene adapters and playback
  persistence/   Project serialization and migrations
  ui/            Shared components and design tokens
  fixtures/      Analytic and reference model corpus
```

Engine and model packages must not depend on UI or desktop packages. Start with the smallest separations needed to enforce these boundaries; consolidate packages if the split adds needless overhead. Prefer a new repository inspired by T3 Code's architecture rather than carrying its application-specific code.

### Project and command contracts

Proposed portable project directory: `project.json` (schema, parameters, topology and scenario overrides), `layout.json` (scene coordinates and visual metadata), `assets/` (relative asset references), and optional `runs/` (manifests, summaries, bounded traces). An archive export may bundle these files. Use stable IDs, explicit units, sorted/canonical semantic serialization, atomic saves and migrations. Never silently overwrite a newer unsupported schema. Project content can be version controlled; runtime artifacts may be excluded by default.

Example public command families (names illustrative): `project.open`, `model.inspect`, `model.validate`, `model.apply`, `scenario.create`, `simulation.start`, `job.status`, `job.cancel`, `experiment.run`, `results.compare`, `results.export`. The command catalog publishes schemas, examples, effects and permissions. Batch edits validate against the current revision and commit atomically as one undo step. Jobs return IDs immediately and report progress separately; cancellation and error codes are shared across GUI, CLI and MCP.

## 8. Privacy, security and openness

Core functionality works offline without registration, subscriptions or cloud AI. Project and run data stay local unless the user explicitly exports or connects to a service. Bind local services to loopback by default and require a per-session credential or equivalent authenticated IPC. Restrict origins, use Electron context isolation and sandboxing, disable Node integration for renderer content, and validate every IPC/API request. Asset import, project extraction and report rendering must prevent path traversal, script execution, remote fetches without consent and unbounded resource consumption.

MCP distinguishes read, write, run and export scopes; read-only is the default for externally attached agents until granted. Model writes show reviewable diffs or use a user-configured scoped policy. File export outside approved roots, external access and destructive actions require explicit approval. Use model-based expression evaluation with a bounded safe grammar, not arbitrary JavaScript execution. Bound job concurrency, event count, model size and trace retention, and return actionable errors. Do not collect telemetry without opt-in; provide user-controlled, sanitized diagnostics.

Proposed license: Apache-2.0 for the project source, subject to maintainer approval and dependency/asset compatibility review. Publish the project schema, command specification, fixtures, build instructions and contribution policy. Use an independent design and original assets or appropriately licensed components; preserve required notices. No mandatory proprietary format or paid AI dependency. Commercial hosting/support, if any, is an unresolved business decision.

## 9. Release criteria

All P0 acceptance cases and the following gates must pass before a stable initial release. Performance numbers are proposed engineering targets, not benchmarks already measured. Record exact builds, OS, hardware, model fixtures and repetitions before formal testing.

| Category        | Release gate                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Correctness     | 100% of approved deterministic fixtures; analytic/reference stochastic fixtures meet predeclared acceptance bands. Fixtures cover event ordering, blocking, resource contention, failures, routing, warm-up, accounting and cancellation.                                                                                                                                                                           |
| Reproducibility | Identical semantic model + seed + settings + supported engine version yields identical discrete event ordering and count metrics across supported execution surfaces; floating-point metrics within documented tolerance.                                                                                                                                                                                           |
| Performance     | Proposed headless gate: 1 million executed events in 10 seconds or less on a documented 8-core, 16 GB reference laptop, with graphics disabled and default summary-only recording. Proposed interactive gate: p95 frame time <= 33.3 ms in a defined scene with 1,000 moving entities and 100 stations; record GPU, resolution and settings. Recalibrate after prototype profiling, not by silently relaxing gates. |
| Scalability     | Reference model with 100 stations and 10,000 cumulative entities completes; 50-replication experiment completes with bounded concurrency and no unbounded trace or memory growth. Cancellation returns control within 2 seconds for supported test workloads.                                                                                                                                                       |
| Reliability     | No open critical correctness, security or data-loss defects; 100 save/reopen and interruption/recovery test cycles pass; unsaved recovery and failed-run handling verified.                                                                                                                                                                                                                                         |
| Usability       | Core task success target in O2 met; decision exercise target in O3 met. Keyboard navigation, accessible labels, contrast and errors reviewed against applicable WCAG 2.2 AA criteria; no severity-1 usability blockers.                                                                                                                                                                                             |
| Supportability  | Install/update/uninstall and offline run tested on the published OS support matrix. Document model semantics, examples, CLI/MCP schemas, known limits and reproducibility steps; sanitized diagnostic export available.                                                                                                                                                                                             |
| Localization    | English UI initially; externalize user-facing strings, separate locale display from canonical numeric/units serialization, and test decimal/date formatting in at least two locales.                                                                                                                                                                                                                                |
| Security        | Electron hardening, project/asset validation, command authorization, origin checks, secret storage if applicable, and dependency/license review complete; no unresolved critical or high-severity exploitable findings in supported paths.                                                                                                                                                                          |

### Reference verification suite

- Deterministic line: one entity at t=0 then every 10 seconds, one processor taking 8 seconds, unlimited buffer, run interval [0,100). Expect 10 arrivals, 10 completions, no queue waiting, 80 busy seconds and no WIP at the horizon.
- Bottleneck: one entity every 5 seconds starting at t=0, one processor taking 10 seconds, unlimited buffer, run interval [0,100). Expect 20 arrivals, 9 completions (completion at t=100 excluded), 11 remaining entities including the one in service, and 100 busy seconds. Verify exact state and accounting at the boundary.
- Closed-form M/M/1 queue: lambda < mu, appropriate warm-up, independent replications; compare utilization, mean WIP and mean system time against rho, rho/(1-rho) and 1/(mu-lambda), respectively, with statistically justified acceptance bands.
- Finite buffers, simultaneous events, resource capacity, downtime/resume, batch/split and bounded transport: use hand-calculated event sequences and invariant tests.
- Cross-surface: same fixture via UI, CLI and MCP, with animation on/off and multiple playback speeds; compare normalized outputs.
- Real-world validity: calibrate a pilot model against held-out observed throughput, lead-time and queue data with domain-expert-approved tolerances. Passing software verification does not establish that any particular model is valid for a facility.

## 10. Launch measurement and validation

North-star metric proposal: **completed decision experiments** — projects with a baseline, at least one alternative and a reviewed comparison. Measure via opt-in, aggregate instrumentation or consenting pilot studies; never require telemetry or send model contents. Track activation (first valid run), comparison completion, repeat project use, task completion time, crash-free runs, validation error categories and automation completion rate. GitHub stars/downloads are community interest signals, not proof of engineering adoption.

Discovery must include process engineers, warehouse analysts and simulation specialists. Observe current workflows, collect de-identified sample models, test a prototype, and compare task effort against available tools. Obtain domain review of engine semantics and statistical methods. Evaluate whether the combination of openness, UX and automation provides enough incremental value to switch or adopt. Use the findings to revise requirements and release targets.

## 11. Risks, assumptions and unresolved decisions

| Risk or assumption                                     | Response                                                                                                                                                                                            |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open source alone is not a moat                        | Demonstrate a superior end-to-end automation and reproducibility workflow; validate against JaamSim and commercial alternatives.                                                                    |
| Incorrect models look convincing in 3D                 | Keep the engine independent, surface assumptions, validate against analytical/independent fixtures, and state model limitations.                                                                    |
| JavaScript workload or scene performance is inadequate | Benchmark before optimizing; worker isolation, bounded traces, instancing and throttled updates first. Native/WASM acceleration remains a possible measured optimization, not a launch requirement. |
| Domain scope becomes too large                         | Protect the DES production-line and warehouse core; defer detailed physics, live machine integrations and general simulation paradigms.                                                             |
| Agents create invalid or misleading scenarios          | Schema validation, scoped commands, scenario diffs, immutable run manifests, reproducible metrics and reviewable assumptions.                                                                       |
| Name, license or asset conflicts                       | Torvel is provisional; complete trademark, domain, registry and open-source license/asset checks before branding or distribution.                                                                   |

Open decisions: initial customer segment and pilot access; minimum OS/GPU support; precise timing resolution and event phase table; statistical acceptance bands; project archive specification; library selection and benchmark hardware; optional commercial model. Proposed stack and scope are not yet approved engineering designs. No customer interviews, proof-of-concept implementation or benchmark execution has been performed for this PRD.

## 12. References and document maintenance

- Martin Cagan / SVPG, [How To Write a Good PRD](https://www.svpg.com/wp-content/uploads/2024/07/How-To-Write-a-Good-PRD.pdf): purpose, users, scenarios, prioritized requirements, objective traceability and release gates. Schedule intentionally omitted at the user's request.
- [SolidCraft](https://github.com/tangency-labs/solidcraft): open core, shared commands, headless execution and MCP inspiration.
- [T3 Code](https://github.com/pingdotgg/t3code): desktop/server/client architecture; see [desktop package](https://github.com/pingdotgg/t3code/blob/main/apps/desktop/package.json), [web package](https://github.com/pingdotgg/t3code/blob/main/apps/web/package.json), [server package](https://github.com/pingdotgg/t3code/blob/main/apps/server/package.json), and [root package](https://github.com/pingdotgg/t3code/blob/main/package.json).
- [AnyLogic feature overview](https://www.anylogic.com/features/), [FlexSim warehousing simulation](https://www.flexsim.com/warehousing-simulation/), [JaamSim](https://jaamsim.com/): competitive references.
- Three.js documentation: [OrthographicCamera](https://threejs.org/docs/pages/OrthographicCamera.html) and [InstancedMesh](https://threejs.org/docs/pages/InstancedMesh.html).

This is a living PRD. Track changes to objectives, scope and acceptance criteria in version control; record decisions and evidence. Review each requirement with product, design, engineering, QA and a domain expert before treating it as final. Implementation details may change provided product behavior, user requirements and agreed constraints are preserved.
