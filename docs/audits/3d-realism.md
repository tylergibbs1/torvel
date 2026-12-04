# 3D realism and accuracy

How to make the 3D view look like a real plant and show exactly what the engine computed, at any time, including after a scrub. Written with a spike on branch `worktree-agent-aa94d504200136d98` (commits 224db68, 4c24725, a338ed6) that proves the core of it.

## Recommendation in one paragraph

Drive every entity from an engine **motion log** (one row per entity stay: object, in, done, out), never from frame-to-frame animation. A pure function `placeAt(index, holders, t)` turns the log into positions, so a frame at time t is the same whether you played to t or seeked to it. Keep machines **parametric** (generated in code from block kind and footprint, instanced, tinted by state). Add an **optional, separately downloaded mesh pack** for the few kinds where a scanned-quality mesh earns its weight (forklift, pallet jack, pallets, racks, crates). Light with a code-generated `RoomEnvironment` (no HDR download). Stay on `WebGLRenderer` until the post-processing stack moves to TSL.

## 1. Accuracy: entities driven by engine events

### What the engine had

Integer 1 ms ticks, a seed, replay-from-0 seek (`packages/commands/src/playback.ts`), snapshots defined as "state after all events < t", history of per-object state and occupancy lanes. No per-entity record: the 3D view could only spread anonymous tokens over occupied objects, so a part never had an identity, an order or a travel time.

### What the spike added

- `packages/engine/src/history/motion.ts` — `MotionRecorder`. `FlowNode.markEnter` calls `ctx.entered`, `retire` closes the stay, `record("finish")` marks the processing done. Append-only, ids ascending with `inMs`. Bounded by `DEFAULT_MOTION.capacity` (2^18 stays); past it the log says `complete: false`.
- `packages/contracts/src/motion.ts` — `MotionLog` zod schema (columnar: `id, entity, object, inMs, doneMs, outMs`, `-1` = not yet). Refinements reject bad lengths, bad object indices and out-of-order ids at the boundary, so the index can trust its input.
- `packages/contracts/src/motion-index.ts` — `MotionStore` (merges windows by stay id) and `MotionIndex` (60 s bucket checkpoints; `at(t)` costs O(active + stays in one bucket)). Results sorted by object, then `inMs`: the queue order.
- `simulation.motion` command (read scope, windowed `[fromMs, toMs]`), so CLI and MCP agents get the same log as the GUI.
- `apps/web/src/workspace/three/motion/place.ts` — holders per object (grid for queues and docks, station for processors, route for path-bound links) and `placeAt`. Route progress is exact: a part entered at `inMs` and finished travel at `doneMs`, so position = lerp along the polyline. Only the live edge (doneMs unknown yet) estimates from speed. Accumulation keeps `ROUTE_PITCH` (0.55 m) between parts; no passing.
- `apps/web/src/state/frame-bus.ts` `playheadMs(now)` blends between published frame times and jumps on seek-back; motion for a frame is fetched before the frame is published, so the log always covers the displayed time.

### Proof

- `packages/commands/test/motion.test.ts`: for production-line and warehouse, the set of entities and their objects derived from the log at 8 probe times (1 ms … 3.5 h) equals the engine snapshot after a seek-back to that time. Windowed reads merged equal one read; the log is identical after seek back and replay.
- `apps/web/test/motion-place.test.ts`: exact path progress (x = 12.5 m at 45 s on a 20 s, 10 m route), accumulation spacing, no passing, queue order, and "same picture whatever was shown before".
- In headless Chrome on the GPU, the 3D canvas at t = 2 h reached by playing forward and by seeking to 3 h and back is pixel-identical (crop md5 `bf6d2ca340675915e955b0c66599600b` both ways).

### What the engine must still expose

1. **Queue order under non-FIFO disciplines** (priority, LIFO): today the view infers order from `inMs`. Record a rank change or the discipline per queue.
2. **Resource units**: seize/release per unit index with the station served, so operators and forklifts walk to the right machine instead of standing in their pool.
3. **Pauses inside a stay**: preemption, downtime and shift breaks as segments, so processing progress (and a belt that stops) is exact rather than assumed continuous.
4. **Conveyor semantics**: accumulating vs non-accumulating and the belt's stop/start times. The spike assumes accumulating with a fixed pitch.
5. **Transporter routes**: the path and leg times a vehicle took, not only start/end objects.
6. **Keyframes for long runs**: a checkpointed seek so scrubbing a 30-day run doesn't replay from 0; and a rolling window or spill-to-disk when the log passes capacity (`complete: false` today just stops recording).

## 2. Realism: parametric models vs a mesh library

### Parametric (what the spike did)

`apps/web/src/workspace/three/machine-parts.ts` now builds, from block kind and footprint: a machining cell (plinth, enclosure, window, chip drawer, pendant, coolant tank, loading table), a dock (plate, posts, shutter, bumpers), a roller table, a belt conveyor (legs, end drums, side rails), an operator figure for resource pools, and an aisle lane for walked paths. Entities are a rounded tote; carriers a low mobile base. Everything stays merged per kind and instanced, so state tint (`withTintGlow`) and selection outline work unchanged and scale to any footprint.

Before/after: `before-running-close.png` vs `after-running-close.png` in the scratchpad folder (list below). Before: slabs with white cubes. After: recognisable cells with parts on their loading tables, a belt with parts riding it, operators.

Strengths: no assets, no licence work, any size, tints cleanly in the Graphite palette, tiny. Weakness: vehicles, pallets and racking look toy-like at close range.

### Mesh library option: NVIDIA SimReady (huggingface.co/datasets/nvidia/simready-assets)

- **Licence**: every sampled asset (18) ships the same 18 657-byte CC-BY-4.0 `LICENSE.txt`; no prescribed attribution string. Proposed notice: "Contains 3D models from NVIDIA SimReady Assets (huggingface.co/datasets/nvidia/simready-assets), CC BY 4.0, converted to glTF and modified." Goes in `THIRD-PARTY-NOTICES.md` and each file in `provenance.json` as `thirdParty`.
- **Avoid (branded)**: wd40, super_lube, thorlabs, seattle tables, amf chair, o3dyn pallet; check the forklift decal texture for a logo before shipping.
- **Gaps**: no people, robot arms, AMRs or CNC machines. Those stay parametric regardless.
- **Format**: `.usd`/`.usda` with payload layers, PNG textures, MDL plus a `UsdPreviewSurface` (keep the preview surface, drop MDL). UDIM textures are unsupported in three. Meshes are dense (10–25 MB geometry each).
- **Pipeline**: usd-core (Python) flatten payloads → Blender USD import → decimate to ≤20 k triangles at LOD0, ≤3 k at LOD1 → glTF export → `gltf-transform` (`dedup`, `weld`, `meshopt`, KTX2 ETC1S at 1K, UASTC for normals) → load with `GLTFLoader.setMeshoptDecoder` + `setKTX2Loader`. Budget: ≤600 KB per asset, ≤8 MB for the pack. UDIM forklifts need a re-bake to one atlas.
- **Instancing and state on meshes**: one `InstancedMesh` per mesh primitive (or `BatchedMesh` with `addGeometry`/`addInstance`/`setColorAt` for mixed kinds). State tint multiplies the base colour through `setColorAt`; keep textures mostly neutral (grey metal, orange only as an accent) so Graphite state colours read. The outline pass works on any geometry.

#### Proposed files (not downloaded; go-ahead needed)

Per asset: `simready_usd/sm_<asset>_01.usd`, `payloads/{base.usda, geometries.usd, materials.usda, instances.usda}`, `Textures/*`. Skip `.thumbs`, `source_assets`, physics.

| Asset                               | Files | MB    |
| ----------------------------------- | ----- | ----- |
| vehicle_forklift_orange_a01 (UDIM)  | 16    | 26.1  |
| vehicle_forklift_blue_a01 (UDIM)    | 16    | 26.1  |
| palletJack_lowProfile_a01           | 12    | 13.4  |
| palletJack_heavyDuty_a01            | 12    | 23.9  |
| handTruck_convertible_steel_red_a01 | 22    | 20.9  |
| conveyor_belt_a02                   | 25    | 70.4  |
| conveyor_belt_a05                   | 28    | 72.1  |
| warehouse_conveyorBelt_a02          | 36    | 119.7 |
| rack_h3m_s01                        | 10    | 21.8  |
| rack_large_empty_a01 (UDIM)         | 15    | 26.4  |
| rack_f04                            | 14    | 30.9  |
| shelve_steel_heavyDuty_a06          | 10    | 30.2  |
| pallet_a01                          | 11    | 13.1  |
| pallet_block_a01                    | 12    | 16.7  |
| pallet_rackable_blue_a01            | 9     | 28.0  |
| warehouse_klt_small_a01             | 23    | 28.2  |
| crate_blue_a01                      | 9     | 6.0   |
| crate_gray_a08                      | 9     | 5.0   |
| box_cardboard_a01                   | 9     | 9.0   |
| table_packing_heavyduty_c01         | 16    | 41.1  |
| machineGuard_a01                    | 11    | 3.9   |
| wire_machineGuard_a01               | 14    | 8.7   |
| barrier_gate_safety_a02             | 18    | 19.4  |

Total about 650 MB of source for a pack of a few MB after conversion. Excluded as too large: factory workstation (710 MB), workbench (282 MB), small bot (269 MB), robot trolley (874 MB), welding station (591 MB), warehouse shells (~660 MB each).

Disclosure: while listing, the research subagent fetched two small USD text files by mistake (the first 600 bytes of a 23 KB root `.usd` and the 38 KB `materials.usda` of `vehicle_forklift_blue_a01`). Nothing was saved to the repo; no mesh or texture was downloaded.

### CC0 alternatives

- Kenney (Factory Kit, Mini/Animated Characters): CC0, low-poly, stylistically close to the parametric look; good for people.
- Quaternius: CC0 (check each pack; some are under a separate licence), animated people and a robot.
- Poly Haven: CC0 shelves, crates, hand truck, crane, drill press; no forklift, conveyor or pallets; terms forbid scraping, so manual download only.

### Hybrid decision

- **Parametric, always**: processors/cells, queues, conveyors (they must stretch to any length), docks, sources/sinks, paths, operators (or Kenney/Quaternius people later), entities.
- **Mesh pack**: forklift, pallet jack, hand truck (transporters); pallets, racks, crates, cardboard boxes (entity and storage shapes); machine guards and safety gates (decor).
- **Delivery**: an optional pack fetched on first use from a pinned release URL with a SHA-256 manifest, stored in the user data folder, with the parametric shape as the fallback. Not in the repo (keeps clones small and the licence surface out of the core), not a separate install.

## 3. Performance

### Measured (headless Chrome, ANGLE Metal on Apple M5 Pro, 1440×900, real time)

| Scene                               | Active entities | fps (rAF) | Rendered fps | p95 ms | Max ms | Frames >20 ms |
| ----------------------------------- | --------------- | --------- | ------------ | ------ | ------ | ------------- |
| Before, line with paths, running    | 3–6             | 59.9      | n/a          | 16.8   | 50     | 1             |
| After, line with paths, running     | 5               | 59.8      | n/a          | 16.7   | 66.7   | 1             |
| After, stress, wide                 | 3 831           | 60.1      | 60.1         | 16.7   | 16.8   | 0             |
| After, stress, wide                 | 11 674          | 60.2      | 60.2         | 16.8   | 16.8   | 0             |
| After, stress, close-up             | 11 674          | 60.2      | 60.2         | 16.8   | 16.8   | 0             |
| After, stress (earlier run, capped) | 28 408 in log   | 60.0      | n/a          | 16.8   | 50     | 1             |

"Rendered fps" counts frames that issued WebGL draws (207 draw calls a frame wide, 159 close). The occasional single long frame is a motion fetch landing; at 12 k entities with the corrected counter there were none. CPU: `placeAt` for 10 000 active entities out of 100 000 stays takes 1.4 ms in Node (`apps/web/test/motion-budget.test.ts` guards < 8 ms).

### Budget for a 16.7 ms frame

| Work                                      | Budget |
| ----------------------------------------- | ------ |
| Motion index query + placement (10 k)     | 2 ms   |
| Instance matrix/colour upload             | 1 ms   |
| React/R3F (no per-frame setState)         | 0.5 ms |
| GPU: scene, shadows, post (N8AO half-res) | 8 ms   |
| Headroom (GC, fetch landing, OS)          | 5 ms   |

Rules: mutate instance buffers in `useFrame`, never `setState` per frame (R3F pitfalls doc); one draw call per kind via `InstancedMesh`/`BatchedMesh`; `frameloop="demand"` when paused; `Detailed` LOD for meshes; static shadows (`ContactShadows frames={1}` or `AccumulativeShadows`) rather than a dynamic shadow map over a 100 m floor, or CSM if a dynamic sun is wanted. Move `placeAt` to a worker only past ~50 k active.

## 4. What LLM-era tooling unlocks

- **Agents read the same motion log**: `simulation.motion` lets an MCP agent answer "where was part 1042 at 02:13 and why did it wait" from the record, not from a screenshot. Add an `entity.trace` convenience command next.
- **Geometry as code**: parametric parts are short, typed functions an agent can extend ("add a robot cell with a fence") and a test can pin; meshes are opaque.
- **Visual regression by agent**: the spike's capture harness (CDP, GPU Chrome, crop md5) is the shape of a check an agent can run after a 3D change; promote it to a `pnpm check:3d` smoke that compares a seeked frame with a played frame.
- **Asset pipeline scripts**: USD → glTF conversion, decimation and licence-notice generation are mechanical and scriptable; an agent can run them under the go-ahead gate with the provenance entry written in the same change.

## Context7 API notes

- three `BatchedMesh`: `addGeometry`, `addInstance`, `setMatrixAt`, `setColorAt`, `perObjectFrustumCulled` — mixed kinds in one draw call.
- three `PMREMGenerator.fromScene(new RoomEnvironment(), 0.04)` — image-based light with no HDR file (used in the spike as `RoomLight`).
- three `WebGPURenderer` falls back to WebGL2 but does not run `EffectComposer` or `onBeforeCompile`; the app's `PostFx` and `withTintGlow` would need TSL and `RenderPipeline` first. CSM there is `CSMShadowNode`; on WebGL it is the `CSM` addon with `setupMaterial`.
- `GLTFLoader.setMeshoptDecoder` and `setKTX2Loader` are required for meshopt/Basis assets; meshopt decode adds load-time CPU.
- three's USDZ loader skips list-op fields and is geometry-only: convert USD offline, never load it at runtime.
- drei `Environment` presets come from a CDN and are "not meant for production"; `ContactShadows frames={1}` for static scenes; `AccumulativeShadows` costs nothing once converged; `SoftShadows` recompiles every shader; `Bvh` wraps three-mesh-bvh for picking; `Detailed` switches LOD by distance.
- R3F: mutate in `useFrame` with deltas; `frameloop="demand"` renders only on change.
- `@react-three/postprocessing` `N8AO`: `quality`, `halfRes`, `aoRadius`, `denoiseSamples`; self-contained (no normal pass).
- Electron: `app.getGPUFeatureStatus()` after `gpu-info-update` reports WebGL/WebGL2 status; use it to pick the quality tier at start.

## Phased plan

| Phase | Work                                                                                               | Owner (area)      | Files                                                                                                                                   |
| ----- | -------------------------------------------------------------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Land the motion log and command (spike commit 224db68) with docs in the MCP skill                  | engine + commands | `packages/engine/src/history/motion.ts`, `packages/contracts/src/motion*.ts`, `packages/commands/src/commands/simulation.ts`, `skills/` |
| 2     | Land placement and parametric models (4c24725); split `Scene.tsx` entity code into `three/motion/` | web 3D            | `apps/web/src/workspace/three/{Scene.tsx,machine-parts.ts,motion/place.ts}`                                                             |
| 3     | Engine exposure 1–4 above (queue rank, resource units, pause segments, conveyor mode)              | engine            | `packages/engine/src/nodes/*`, `history/motion.ts`, `MotionLog` schema                                                                  |
| 4     | Walking operators and transporters from unit records; `entity.trace` command                       | web 3D + commands | `motion/place.ts`, new `motion/units.ts`                                                                                                |
| 5     | Seek checkpoints and log spill for long runs                                                       | engine + commands | `packages/commands/src/playback.ts`, `history/motion.ts`                                                                                |
| 6     | Optional mesh pack: conversion scripts, manifest, loader, fallback, notices                        | web 3D + tooling  | `scripts/gen-mesh-pack.ts`, `apps/web/src/workspace/three/assets/`, `provenance.json`, `THIRD-PARTY-NOTICES.md`                         |
| 7     | Lighting/AO tiers by GPU status; `pnpm check:3d` seek-vs-play smoke                                | web 3D + desktop  | `apps/desktop`, `apps/web/src/workspace/three/PostFx.tsx`, `scripts/`                                                                   |

## Risks

- **Log size**: 2^18 stays covers a shift of a busy line, not a month; phase 5 is required before long runs show entities.
- **Inferred semantics**: until phase 3, queue order and belt behaviour are inferred; a priority queue will draw in arrival order. Tests pin the current assumption so the change is visible.
- **Live-edge estimate**: route progress uses link speed only while `doneMs` is unknown; the part can snap slightly when the real time lands.
- **Mesh pack**: licence and brand review per file; UDIM re-bake effort; textures fighting state tint; a download that fails offline (fallback required).
- **WebGPU**: migration blocked by `onBeforeCompile` and `EffectComposer` use; don't start it for realism alone.
- **Measurement**: numbers are from one M5 Pro; integrated and older GPUs need a run before setting default quality.

## Spike artefacts

Kept outside the repo in the spike session's scratchpad folder `3d-realism/`: `before-*.png`, `after-*.png` (idle, running, running-close, t2h-forward, t2h-after-seek-back, t2h-wide), `before-run.mp4`, `after-run.mp4`, `stress-4000-*`, `stress-12000-*`, `*-report.json`, and `tools/` (capture harness, test-project generator).
