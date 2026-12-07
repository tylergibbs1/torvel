import {
  type AttributeValue,
  byKind,
  type DatasetId,
  type EntityTypeId,
  type EntityTypeMetrics,
  type HistoryDataset,
  MAX_SERIES_BUCKETS,
  type MotionLog,
  type ObjectId,
  type ObjectMetrics,
  type ObservedSeries,
  type RailBlockState,
  type RailPose,
  type ReplicationResult,
  type RunHistory,
  type SimSnapshot,
  type Sketch,
  type StatisticId,
  type StatisticResult,
  type Tallies,
  TorvelError,
  type Trace,
  type TraceKind,
} from "@torvel/contracts";
import {
  type Dispatchable,
  type EntityView,
  type EventOwner,
  NO_UNIT,
  NOT_RECORDED,
  type Observed,
  Phase,
  type SimContext,
  type SimEvent,
  type WalkPart,
  WHOLE_WALK,
} from "./context.ts";
import type { CoupledOptions, CoupledSimulation, Coupling } from "./coupling.ts";
import { DecisionQueue } from "./decisions.ts";
import type { EngineModel } from "./engine-model.ts";
import type { Entity } from "./entity.ts";
import { wireFluid } from "./fluid/index.ts";
import { EventHeap } from "./heap.ts";
import {
  checkMotionOptions,
  type MotionOptions,
  MotionRecorder,
  type MotionRequest,
} from "./history/motion.ts";
import {
  checkHistoryOptions,
  type HistoryOptions,
  HistoryRecorder,
  type HistoryRequest,
} from "./history/recorder.ts";
import { FleetTransportNode } from "./nodes/fleet/index.ts";
import { type FlowNode, MS_TO_S } from "./nodes/flow-node.ts";
import { HoldingLedger } from "./nodes/holdings.ts";
import { BUILD_NODE } from "./nodes/index.ts";
import { PoolRuntime } from "./nodes/pool.ts";
import { GateNode } from "./nodes/process/gate.ts";
import { ProcessorNode } from "./nodes/process/processor.ts";
import { QueueNode } from "./nodes/process/queue.ts";
import { SourceNode } from "./nodes/process/source.ts";
import type { Resident } from "./nodes/resident.ts";
import { ResourceArbiter } from "./nodes/resource-arbiter.ts";
import { ScheduleRuntime } from "./nodes/schedule.ts";
import { MAX_UNITS } from "./nodes/unit-capacity.ts";
import { type Pcg32, substream } from "./rng.ts";
import { BucketSeries } from "./stats.ts";
import { ObserverRecorder, SimProbes } from "./stats-observers.ts";
import { SystemStats } from "./system-stats.ts";
import { TraceRecorder } from "./trace-recorder.ts";
import { WaitList } from "./wait-list.ts";
import { openLoopWarning, type Verdict, WaitGraph, type WaitsFor } from "./waits-for.ts";

export const DEFAULT_MAX_EVENTS_PER_INSTANT = 100_000;

export interface SimulationOptions {
  /** Replication seed, 0..2^32-1. */
  readonly seed: number;
  /** Ticks; events at t >= horizon are never processed. */
  readonly horizon: number;
  /** Ticks; statistics reset at this time. Default 0. */
  readonly warmup?: number;
  /** Replication index reported in results. Default 0. */
  readonly replication?: number;
  /** Record up to this many trace entries. Default: no trace. */
  readonly traceLimit?: number;
  /** Report time-weighted WIP in this many equal buckets of [warmup, horizon). Default: none. */
  readonly wipBuckets?: number;
  /** Opt-in observations kept for analysis (results.series, results.distribution). Default: none. */
  readonly observe?: ObserveOptions;
  /** Livelock bound: events allowed at one instant before failing. */
  readonly maxEventsPerInstant?: number;
  /** Record every object's state history (bounded). Default: not recorded. */
  readonly history?: HistoryOptions;
  /** Record where every entity was over time (bounded). Default: not recorded. */
  readonly motion?: MotionOptions;
  /** External routers stop the run for an outside decision (`DecisionSimulation`). Default: they route round-robin. */
  readonly decisions?: boolean;
}

/** An external router or dispatching fleet waiting for its choice, as an outside policy sees it. */
export interface DecisionPoint {
  /** The router, or the fleet whose vehicles are the options. */
  readonly routerId: ObjectId;
  readonly kind: "route" | "dispatch";
  readonly entity: {
    readonly id: number;
    readonly type: EntityTypeId;
    readonly attributes: Readonly<Record<string, AttributeValue>>;
  };
  /** The router's targets in rule order, or the fleet's vehicles; the choice is an index. */
  readonly options: readonly {
    readonly objectId: ObjectId;
    readonly load: number;
    readonly canAccept: boolean;
    /** Dispatch only: the vehicle's number and, while it is free, its empty drive seconds to the pickup. */
    readonly vehicle?: number;
    readonly travelSeconds?: number | null;
  }[];
}

/** A simulation created with `decisions: true`: it pauses where an outside policy must choose. */
export interface DecisionSimulation extends Simulation {
  /** Runs until an external router needs a choice; null once the horizon is reached. */
  nextDecision(): DecisionPoint | null;
  /** Answers the decision `nextDecision` returned with an index into its options. */
  decide(option: number): void;
  /** Entities that left through sinks since time 0 (the warm-up does not reset it). */
  readonly completedTotal: number;
}

/**
 * `buckets`: time-weighted mean WIP and flow-object occupancy in this many equal buckets of
 * [warmup, horizon). `tallies`: per-entity observations (cycle time, time in object, queue wait)
 * in relative-accuracy sketches. Both only observe: results and traces are unchanged.
 */
export interface ObserveOptions {
  readonly buckets?: number | undefined;
  readonly tallies?: boolean | undefined;
}

export interface CancellationControl {
  readonly isCancelled: () => boolean;
  /** Check the flag every this many events. Default 10 000. */
  readonly checkEvery?: number;
}

/**
 * One replication of a model, advanced by events. Observing it (snapshot,
 * results, trace) never changes its course, so animation cannot affect results.
 */
export interface Simulation {
  /** Current simulation time in ticks. */
  readonly now: number;
  readonly horizon: number;
  readonly eventCount: number;
  readonly finished: boolean;
  /** Process the next event. Returns false (and moves the clock to the horizon) when none remain before it. */
  step(): boolean;
  /** Process every event with t < min(time, horizon), then set the clock to that time. */
  advanceTo(time: number): void;
  /** Run to the horizon, or until cancelled. */
  runToHorizon(control?: CancellationControl): "completed" | "cancelled";
  snapshot(): SimSnapshot;
  /** Metrics over [warmup, now]. */
  results(status?: "completed" | "cancelled"): ReplicationResult;
  trace(): Trace | null;
}

/** A simulation created with `history`: it can also read back what happened so far. */
export interface RecordingSimulation extends Simulation {
  /** Recorded history over a window of `[0, now)`. */
  history(request: HistoryRequest): RunHistory;
  /** Memory reserved for the history, fixed when the simulation is created. */
  readonly historyBytes: number;
}

/** A simulation created with `history` and `motion`: it can also say where every entity was. */
export interface MotionSimulation extends RecordingSimulation {
  /** Entity stays overlapping a window of `[0, now]`. */
  motion(request: MotionRequest): MotionLog;
}

export function createSimulation(
  model: EngineModel,
  options: SimulationOptions & { readonly history: HistoryOptions; readonly motion: MotionOptions },
): MotionSimulation;
export function createSimulation(
  model: EngineModel,
  options: SimulationOptions & { readonly history: HistoryOptions },
): RecordingSimulation;
export function createSimulation(
  model: EngineModel,
  options: SimulationOptions & { readonly decisions: true },
): DecisionSimulation;
export function createSimulation(model: EngineModel, options: SimulationOptions): Simulation;
export function createSimulation(model: EngineModel, options: SimulationOptions): Simulation {
  return new SimulationImpl(model, options, null);
}

/** A simulation a hybrid run steps instant by instant (see `coupling.ts`). */
export function createCoupledSimulation(
  model: EngineModel,
  options: CoupledOptions,
): CoupledSimulation {
  return new SimulationImpl(model, options, options.coupling);
}

function checkOptions(o: SimulationOptions): void {
  const bad = (msg: string) => {
    throw new TorvelError("invalid_input", msg);
  };
  if (!Number.isInteger(o.seed) || o.seed < 0 || o.seed > 0xffff_ffff) bad("seed must be a uint32");
  if (!Number.isSafeInteger(o.horizon) || o.horizon <= 0)
    bad("horizon must be a positive integer tick count");
  const w = o.warmup ?? 0;
  if (!Number.isSafeInteger(w) || w < 0 || w >= o.horizon)
    bad("warmup must be an integer in [0, horizon)");
  const b = o.wipBuckets;
  if (b !== undefined && (!Number.isInteger(b) || b < 1 || b > MAX_SERIES_BUCKETS))
    bad(`wipBuckets must be an integer in [1, ${MAX_SERIES_BUCKETS}]`);
  const ob = o.observe?.buckets;
  if (ob !== undefined && (!Number.isInteger(ob) || ob < 1 || ob > MAX_SERIES_BUCKETS))
    bad(`observe.buckets must be an integer in [1, ${MAX_SERIES_BUCKETS}]`);
  if (o.history !== undefined) checkHistoryOptions(o.history);
  if (o.motion !== undefined) checkMotionOptions(o.motion);
}

class SimulationImpl
  implements MotionSimulation, DecisionSimulation, CoupledSimulation, SimContext
{
  now = 0;
  eventCount = 0;
  finished = false;
  readonly horizon: number;
  readonly system: SystemStats;
  private seq = 0;
  private nextEntityId = 0;
  private readonly heap = new EventHeap<SimEvent>();
  private readonly warmup: number;
  private warmedUp = false;
  private readonly nodes: FlowNode[];
  private readonly arbiter: ResourceArbiter;
  readonly holdings: HoldingLedger;
  private readonly pools: PoolRuntime[];
  private readonly schedules: ScheduleRuntime[];
  private readonly tracer: TraceRecorder | null;
  private readonly wipSeries: BucketSeries | null;
  /** Observed WIP then one series per flow node, in node order; null when not observing buckets. */
  private observed: { wip: BucketSeries; nodes: BucketSeries[] } | null = null;
  private readonly recorder: HistoryRecorder | null;
  private readonly motionRecorder: MotionRecorder | null;
  /** Datasets and user statistics; null when the model defines none. */
  private readonly observers: ObserverRecorder | null;
  private readonly maxPerInstant: number;
  private instant = -1;
  private instantCount = 0;
  private readonly recentOwners: string[] = new Array(1024);
  private readonly waits = new WaitGraph((stuck) => this.stillMoves(stuck));

  private readonly model: EngineModel;
  private readonly options: SimulationOptions;
  readonly decisions: DecisionQueue | null;
  private completedBeforeWarmup = 0;
  private readonly coupling: Coupling | null;
  private readonly driven: ReadonlyMap<ObjectId, SourceNode>;

  constructor(model: EngineModel, options: SimulationOptions, coupling: Coupling | null) {
    this.model = model;
    this.options = options;
    this.coupling = coupling;
    checkOptions(options);
    this.horizon = options.horizon;
    this.warmup = options.warmup ?? 0;
    this.maxPerInstant = options.maxEventsPerInstant ?? DEFAULT_MAX_EVENTS_PER_INSTANT;
    this.tracer = options.traceLimit === undefined ? null : new TraceRecorder(options.traceLimit);
    this.system = new SystemStats(model.entityTypes.length);
    this.decisions = options.decisions === true ? new DecisionQueue() : null;
    this.wipSeries =
      options.wipBuckets === undefined
        ? null
        : new BucketSeries(this.warmup, this.horizon, options.wipBuckets);
    this.schedules = model.schedules.map((s) => new ScheduleRuntime(this, s));
    this.arbiter = new ResourceArbiter(this);
    this.holdings = new HoldingLedger(this, this.arbiter);
    this.pools = model.pools.map((p) => new PoolRuntime(this, p, this.arbiter));
    this.nodes = model.nodes.map((n, index) =>
      byKind(BUILD_NODE, n, {
        ctx: this,
        index,
        pools: this.pools,
        arbiter: this.arbiter,
        drivenSources: coupling?.drivenSources ?? [],
      }),
    );
    this.driven = drivenSources(this.nodes, coupling);
    this.wire();
    this.startObserving(options.observe);
    this.recorder =
      options.history === undefined
        ? null
        : new HistoryRecorder(
            this.model.nodes,
            this.nodes,
            this.pools,
            this.system,
            this.horizon,
            this.warmup,
            options.history,
          );
    this.motionRecorder =
      options.motion === undefined
        ? null
        : new MotionRecorder(
            model.nodes.map((n) => n.id),
            options.motion,
          );
    this.observers =
      model.observers === undefined
        ? null
        : new ObserverRecorder(
            model.observers,
            this.nodes,
            new SimProbes(this.nodes, this.pools, this.system),
            substream(options.seed, "observers", "none"),
          );
    for (const s of this.schedules) s.start();
    for (const n of this.nodes) n.start();
    this.observers?.start(0);
  }

  private wire(): void {
    const resolve = (i: number): FlowNode => {
      const node = this.nodes[i];
      if (node === undefined)
        throw new TorvelError("invalid_input", `node index ${i} out of range`);
      return node;
    };
    this.model.nodes.forEach((spec, i) => {
      const node = resolve(i);
      node.connectTargets(resolve);
      if ("next" in spec) node.connect(resolve(spec.next));
      if (spec.kind === "queue" && spec.timeout?.divert != null && node instanceof QueueNode) {
        node.connectDivert(resolve(spec.timeout.divert));
      }
      if (spec.kind === "fleetTransport" && node instanceof FleetTransportNode) {
        node.connectFleet(resolve(spec.fleet));
      }
    });
    this.model.nodes.forEach((spec, i) => {
      const node = this.nodes[i];
      if (spec.kind === "processor" && node instanceof ProcessorNode && spec.schedule !== null) {
        this.schedules[spec.schedule]?.subscribe(node);
      }
      if (spec.kind === "gate" && node instanceof GateNode && spec.control.kind === "schedule") {
        this.schedules[spec.control.schedule]?.subscribe(node);
      }
    });
    this.model.pools.forEach((spec, i) => {
      const pool = this.pools[i];
      if (pool && spec.schedule !== null) this.schedules[spec.schedule]?.subscribe(pool);
    });
    wireFluid(this, this.model.nodes, this.nodes, (i) => this.changed(resolve(i)));
  }

  // ---------------------------------------------------------------- SimContext

  schedule(delay: number, phase: Phase, owner: EventOwner, fire: () => void): SimEvent {
    const ev: SimEvent = {
      time: this.now + delay,
      phase,
      seq: this.seq++,
      cancelled: false,
      owner,
      fire,
    };
    this.heap.push(ev);
    return ev;
  }

  requestDispatch(node: Dispatchable): void {
    if (node.dispatchPending) return;
    node.dispatchPending = true;
    this.schedule(0, Phase.Dispatch, node, () => {
      node.dispatchPending = false;
      node.dispatch();
    });
  }

  stream(objectId: ObjectId, purpose: string): Pcg32 {
    return substream(this.options.seed, objectId, purpose);
  }

  createEntity(
    type: number,
    createdAt: number,
    at: Resident,
    members: readonly Entity[] = [],
  ): Entity {
    const attrs = this.model.entityTypes[type]?.attributes.map((a) => a.default) ?? [];
    this.system.wip.add(this.now, 1);
    return {
      id: this.nextEntityId++,
      type,
      createdAt,
      attrs,
      members,
      enteredAt: this.now,
      routes: null,
      blockedSince: null,
      offeredAt: null,
      location: at,
      held: null,
      reseizing: null,
      stamps: null,
    };
  }

  retire(e: Entity): void {
    WaitList.admitted(e);
    this.holdings.discard(e);
    e.location = null;
    this.system.wip.add(this.now, -1);
    this.motionRecorder?.close(e.id, this.now);
  }

  record(kind: TraceKind, objectId: ObjectId, entity: Entity | null): void {
    this.tracer?.record({ timeMs: this.now, kind, objectId, entityId: entity?.id ?? null });
    if (kind === "finish" && entity !== null) this.motionRecorder?.done(entity.id, this.now);
    if ((kind === "complete" || kind === "scrap") && entity !== null) {
      this.coupling?.onLeave?.(objectId, kind, withMembers(entity));
    }
  }

  entered(objectId: ObjectId, e: Entity, unit = NO_UNIT): void {
    this.motionRecorder?.entered(objectId, e.id, this.now, unit);
  }

  placed(_objectId: ObjectId, e: Entity, spot: number): void {
    this.motionRecorder?.placed(e.id, spot);
  }

  moved(
    objectId: ObjectId,
    unit: number,
    from: readonly [number, number, number],
    to: readonly [number, number, number],
    ticks: number,
  ): void {
    this.motionRecorder?.moved(objectId, unit, from, to, this.now, this.now + ticks);
  }

  accepted(objectId: ObjectId, e: Entity): void {
    this.observers?.entered(objectId, e, this.now);
  }

  walked(
    pool: ObjectId,
    from: string,
    to: string,
    ticks: number,
    part: WalkPart = WHOLE_WALK,
    unit = 0,
  ): number | null {
    const r = this.motionRecorder;
    return r
      ? r.walked(pool, from, to, { start: this.now, end: this.now + ticks, part, unit })
      : null;
  }

  cutWalk(id: number, ticks: number, toShare: number): void {
    this.motionRecorder?.cut(id, this.now + ticks, toShare);
  }

  railMoved(pose: Omit<RailPose, "atMs">): void {
    this.motionRecorder?.rail("poses", { ...pose, atMs: this.now });
  }

  railBlock(block: Omit<RailBlockState, "atMs">): void {
    this.motionRecorder?.rail("blocks", { ...block, atMs: this.now });
  }

  changed(object: Observed): void {
    if (object.historySlot !== NOT_RECORDED) this.recorder?.flag(object.historySlot);
  }

  stalled(w: WaitsFor): void {
    this.waits.stall(w);
  }

  // ---------------------------------------------------------------- execution

  private processNext(limit: number): boolean {
    for (;;) {
      const ev = this.heap.peek();
      if (ev === undefined || ev.time >= limit) return false;
      // The instant ends while the next event is still pending, so the graph sees it.
      if (ev.time > this.now) this.waits.settle(this.now);
      this.heap.pop();
      if (ev.cancelled) continue;
      this.moveClock(ev.time);
      if (ev.time === this.instant) {
        if (++this.instantCount > this.maxPerInstant) this.livelock();
      } else {
        this.instant = ev.time;
        this.instantCount = 1;
      }
      this.recentOwners[this.eventCount & 1023] = ev.owner.id;
      this.eventCount++;
      ev.fire();
      this.waits.moved(ev.owner);
      this.observers?.observe(this.now);
      if (ev.owner.historySlot !== NOT_RECORDED) this.recorder?.flag(ev.owner.historySlot);
      return true;
    }
  }

  private startObserving(observe: ObserveOptions | undefined): void {
    const buckets = observe?.buckets;
    if (buckets !== undefined) {
      const series = () => new BucketSeries(this.warmup, this.horizon, buckets);
      this.observed = { wip: series(), nodes: this.nodes.map(series) };
    }
    if (observe?.tallies === true) {
      for (const c of this.system.cycleTime) c.track(MS_TO_S);
      this.system.queueWait.track(MS_TO_S);
      for (const n of this.nodes) n.trackTallies(MS_TO_S);
    }
  }

  private moveClock(t: number): void {
    // Every event of the instant has run: whatever is stuck now stays stuck unless it waits
    // for something that can still move (a no-op when processNext settled already).
    if (t > this.now) this.waits.settle(this.now);
    if (t > this.now) this.recorder?.observe(this.now);
    this.wipSeries?.add(this.now, t, this.system.wip.current);
    const observed = this.observed;
    if (observed !== null && t > this.now) {
      observed.wip.add(this.now, t, this.system.wip.current);
      for (const [i, n] of this.nodes.entries())
        observed.nodes[i]?.add(this.now, t, n.occupancyNow);
    }
    if (!this.warmedUp && t >= this.warmup) {
      this.warmedUp = true;
      this.completedBeforeWarmup = this.system.completions;
      this.system.reset(this.warmup);
      this.recorder?.countersReset();
      for (const n of this.nodes) n.resetStats(this.warmup);
      for (const p of this.pools) p.resetStats(this.warmup);
      // Samples before the warm-up ends read the counters before they restart.
      this.observers?.advance(this.warmup);
      this.observers?.reset(this.warmup);
      this.observers?.observe(this.warmup);
    }
    if (t > this.now) this.observers?.advance(t);
    this.now = t;
  }

  /**
   * Whether a pending event, or the partner of a hybrid run, may still change any of `stuck`:
   * a loop is a deadlock only when nothing can. The partner may resize the Services and pools
   * it declared (`Coupling.resized`) at any time; a loop it alone keeps open is warned of if it
   * is still blocked at the horizon (`results().warnings`).
   */
  private stillMoves(stuck: ReadonlySet<WaitsFor>): Verdict {
    const resized = new Set<string>(this.coupling?.resized ?? []);
    const objects = new Set<string>();
    for (const w of stuck) {
      if (w instanceof ProcessorNode && resized.has(w.id)) objects.add(w.id);
      for (const x of w.waitsFor() ?? []) {
        if (x.kind === "units" && resized.has(x.pool)) objects.add(x.pool);
      }
    }
    const [first, ...rest] = [...objects];
    if (first !== undefined) return { kind: "resizable", objects: [first, ...rest] };
    const pending = this.heap.some((ev) => {
      const moves = ev.owner.waiters();
      return moves === null || moves.some((w) => stuck.has(w));
    });
    return pending ? { kind: "moves" } : { kind: "dead" };
  }

  private livelock(): never {
    const counts = new Map<string, number>();
    for (const o of this.recentOwners) if (o !== undefined) counts.set(o, (counts.get(o) ?? 0) + 1);
    const top = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([id, n]) => `${id} (${n})`)
      .join(", ");
    throw new TorvelError(
      "livelock",
      `Livelock: more than ${this.maxPerInstant} events at t=${this.now} ms without the clock advancing. ` +
        `Check for a loop of zero-duration objects. Most active recently: ${top}.`,
    );
  }

  private finish(): void {
    this.moveClock(this.horizon);
    this.finished = true;
  }

  step(): boolean {
    if (this.finished) return false;
    if (this.processNext(this.horizon)) return true;
    this.finish();
    return false;
  }

  advanceTo(time: number): void {
    if (time < this.now) {
      throw new TorvelError(
        "invalid_input",
        `cannot advance backwards from ${this.now} to ${time}`,
      );
    }
    const limit = Math.min(time, this.horizon);
    while (this.processNext(limit));
    if (limit === this.horizon) this.finish();
    else this.moveClock(limit);
  }

  get completedTotal(): number {
    return this.completedBeforeWarmup + this.system.completions;
  }

  nextDecision(): DecisionPoint | null {
    const queue = this.decisions;
    if (queue === null)
      throw new TorvelError("internal", "nextDecision needs a simulation created with decisions");
    while (queue.head === undefined) if (!this.step()) return null;
    const request = queue.head;
    const { router, entity } = request;
    const type = this.model.entityTypes[entity.type];
    const travel = router.travelSeconds;
    return {
      routerId: router.id,
      kind: travel === undefined ? "route" : "dispatch",
      entity: {
        id: entity.id,
        type: this.typeId(entity.type),
        attributes: Object.fromEntries(
          (type?.attributes ?? []).map((a, i) => [a.name, entity.attrs[i] ?? a.default]),
        ),
      },
      options: router.options.map((o, i) => ({
        objectId: o.id,
        load: o.load(),
        canAccept: o.canAccept(entity),
        ...(o.vehicle === undefined
          ? {}
          : { vehicle: o.vehicle, travelSeconds: travel?.call(router, request, i) ?? null }),
      })),
    };
  }

  decide(option: number): void {
    const head = this.decisions?.head;
    if (head === undefined) throw new TorvelError("invalid_input", "No decision is pending.");
    if (!Number.isInteger(option) || option < 0 || option >= head.router.options.length) {
      throw new TorvelError(
        "invalid_input",
        `${head.router.id} has ${head.router.options.length} options; the choice must be an index in [0, ${head.router.options.length - 1}].`,
      );
    }
    this.decisions?.answer(option);
  }

  // ---------------------------------------------------------------- coupling

  nextEventTime(): number | undefined {
    for (let ev = this.heap.peek(); ev !== undefined; ev = this.heap.peek()) {
      if (!ev.cancelled) return ev.time < this.horizon ? ev.time : undefined;
      this.heap.pop();
    }
    return undefined;
  }

  runThrough(time: number): void {
    if (time >= this.horizon) {
      throw new TorvelError(
        "invalid_input",
        `cannot run through ${time}: the horizon is ${this.horizon}`,
      );
    }
    this.advanceTo(time);
    while (this.processNext(time + 1));
  }

  occupancy(object?: ObjectId): number {
    if (object === undefined) return this.system.wip.current;
    const node = this.nodes.find((n) => n.id === object);
    if (node !== undefined) return node.occupancyNow;
    const pool = this.pools.find((p) => p.id === object);
    if (pool !== undefined) return pool.inUseNow;
    throw new TorvelError("invalid_input", `${object} is not an object of the model`);
  }

  setCapacity(object: ObjectId, units: number, at: number): void {
    const target =
      this.pools.find((p) => p.id === object) ??
      this.nodes.find((n): n is ProcessorNode => n.id === object && n instanceof ProcessorNode);
    if (target === undefined)
      throw new TorvelError("invalid_input", `${object} is not a processor or resource pool`);
    if (!this.coupling?.resized.includes(object))
      throw new TorvelError("internal", `${object} was not declared in the coupling's resized`);
    // A pool may have no units (staff not yet arrived); a processor always has a slot.
    const least = target instanceof ProcessorNode ? 1 : 0;
    if (!Number.isInteger(units) || units < least || units > MAX_UNITS)
      throw new TorvelError(
        "invalid_input",
        `capacity must be a whole number from ${least} to ${MAX_UNITS}`,
      );
    if (at < this.now)
      throw new TorvelError("invalid_input", `cannot change capacity at ${at}, before ${this.now}`);
    this.schedule(at - this.now, Phase.Failure, target, () => target.setCapacity(units));
  }

  inject(source: ObjectId): number {
    const node = this.driven.get(source);
    if (node === undefined)
      throw new TorvelError("invalid_input", `${source} is not a driven source`);
    return node.inject();
  }

  runToHorizon(control?: CancellationControl): "completed" | "cancelled" {
    if (control === undefined) {
      while (this.processNext(this.horizon));
    } else {
      const every = control.checkEvery ?? 10_000;
      let n = 0;
      while (this.processNext(this.horizon)) {
        if (++n >= every) {
          n = 0;
          if (control.isCancelled()) return "cancelled";
        }
      }
    }
    this.finish();
    return "completed";
  }

  // ---------------------------------------------------------------- observation

  private views(): EntityView[] {
    const out: EntityView[] = [];
    for (const n of this.nodes) n.contents(out);
    return out;
  }

  private typeId(type: number): EntityTypeId {
    const t = this.model.entityTypes[type];
    if (t === undefined) throw new TorvelError("internal", `unknown entity type index ${type}`);
    return t.id;
  }

  snapshot(): SimSnapshot {
    const objects: SimSnapshot["objects"] = {};
    for (const n of this.nodes) {
      const fluid = n.fluidView();
      objects[n.id] = {
        state: n.state(),
        occupancy: n.occupancyNow,
        capacity: n.capacity(),
        ...(fluid === null ? {} : { fluid }),
      };
    }
    for (const p of this.pools) {
      objects[p.id] = { state: p.state(), occupancy: p.inUseNow, capacity: p.spec.capacity };
    }
    const entities: SimSnapshot["entities"] = [];
    this.nodes.forEach((n) => {
      const views: EntityView[] = [];
      n.contents(views);
      for (const v of views) {
        entities.push({
          id: v.entity.id,
          type: this.typeId(v.entity.type),
          objectId: n.id,
          activity: v.activity,
          progress: v.progress === null ? null : Math.min(1, Math.max(0, v.progress)),
        });
      }
    });
    return {
      timeMs: this.now,
      horizonMs: this.horizon,
      warmupMs: this.warmup,
      eventCount: this.eventCount,
      finished: this.finished,
      objects,
      entities,
      ...(this.observers === null || this.now < this.warmup
        ? {}
        : {
            statistics: this.observers.statisticResults(this.now) as Record<
              StatisticId,
              StatisticResult
            >,
          }),
    };
  }

  results(
    status: "completed" | "cancelled" = this.finished ? "completed" : "cancelled",
  ): ReplicationResult {
    const now = this.now;
    const start = this.warmedUp ? this.warmup : 0;
    const windowMs = now - start;
    const sys = this.system;

    const unfinished = this.model.entityTypes.map(() => ({ n: 0, ageSum: 0 }));
    const live = this.views();
    for (const v of live) {
      const u = unfinished[v.entity.type];
      if (u) {
        u.n++;
        u.ageSum += now - v.entity.createdAt;
      }
    }
    const entityTypes: Record<EntityTypeId, EntityTypeMetrics> = {};
    this.model.entityTypes.forEach((t, i) => {
      const cycle = sys.cycleTime[i];
      const u = unfinished[i] ?? { n: 0, ageSum: 0 };
      entityTypes[t.id] = {
        completed: cycle?.count ?? 0,
        cycleTime: cycle?.stat(MS_TO_S) ?? null,
        unfinished: u.n,
        unfinishedMeanAgeSeconds: u.n > 0 ? (u.ageSum / u.n) * MS_TO_S : null,
      };
    });

    const objects: Record<ObjectId, ObjectMetrics> = {};
    for (const n of this.nodes) objects[n.id] = n.metrics(now, windowMs);
    for (const p of this.pools) objects[p.id] = p.metrics(now, windowMs);

    const inSystemAtEnd = live.length;
    const conservation = {
      inSystemAtStart: sys.inSystemAtStart,
      arrivals: sys.arrivals,
      created: sys.created,
      completions: sys.completions,
      scrapped: sys.scrapped,
      dropped: sys.dropped,
      consumed: sys.consumed,
      inSystemAtEnd,
      balanced:
        sys.inSystemAtStart + sys.arrivals + sys.created ===
          sys.completions + sys.scrapped + sys.dropped + sys.consumed + inSystemAtEnd &&
        inSystemAtEnd === sys.inSystem,
    };

    return {
      replication: this.options.replication ?? 0,
      seed: this.options.seed,
      status,
      window: { startSeconds: start * MS_TO_S, endSeconds: now * MS_TO_S },
      eventCount: this.eventCount,
      system: {
        arrivals: sys.arrivals,
        completions: sys.completions,
        scrapped: sys.scrapped,
        dropped: sys.dropped,
        throughputPerHour: windowMs > 0 ? (sys.completions / windowMs) * 3_600_000 : null,
        wip: sys.wip.stat(now),
        queueWait: sys.queueWait.stat(MS_TO_S),
      },
      conservation,
      entityTypes,
      objects,
      ...(this.wipSeries === null
        ? {}
        : {
            wipSeries: {
              startSeconds: this.warmup * MS_TO_S,
              bucketSeconds: this.wipSeries.bucketWidth * MS_TO_S,
              means: this.wipSeries.means(),
            },
          }),
      ...(this.observed === null ? {} : { series: this.observedSeries(this.observed) }),
      ...(this.options.observe?.tallies === true ? { tallies: this.tallies() } : {}),
      ...(this.observers === null
        ? {}
        : {
            datasets: this.observers.datasetResults(now),
            statistics: this.observers.statisticResults(now),
          }),
      ...this.warnings(),
    };
  }

  /** Loops the coupled model kept open that the run ended still blocked in. */
  private warnings(): Pick<ReplicationResult, "warnings"> {
    if (!this.finished) return {};
    const [first, ...rest] = this.waits.openLoops().map(openLoopWarning);
    return first === undefined ? {} : { warnings: [first, ...rest] };
  }

  private observedSeries(o: { wip: BucketSeries; nodes: BucketSeries[] }): ObservedSeries {
    const objects: Record<ObjectId, number[]> = {};
    this.nodes.forEach((n, i) => {
      const s = o.nodes[i];
      if (s) objects[n.id] = s.means();
    });
    return {
      startSeconds: this.warmup * MS_TO_S,
      bucketSeconds: o.wip.bucketWidth * MS_TO_S,
      wip: o.wip.means(),
      objects,
    };
  }

  private tallies(): Tallies {
    const cycleTime: Record<EntityTypeId, Sketch> = {};
    this.model.entityTypes.forEach((t, i) => {
      const s = this.system.cycleTime[i]?.sketch();
      if (s) cycleTime[t.id] = s;
    });
    const timeInObject: Record<ObjectId, Sketch> = {};
    for (const n of this.nodes) {
      const s = n.timeInSketch();
      if (s) timeInObject[n.id] = s;
    }
    return { cycleTime, timeInObject, queueWait: this.system.queueWait.sketch() };
  }

  trace(): Trace | null {
    return this.tracer?.toTrace() ?? null;
  }

  history(request: HistoryRequest): RunHistory {
    if (this.recorder === null) {
      throw new TorvelError("internal", "history() on a simulation created without history");
    }
    const read = this.recorder.read(request, this.now);
    if (this.observers === null) return read;
    return {
      ...read,
      datasets: this.observers.historyDatasets(read.fromMs, read.toMs, this.now) as Record<
        DatasetId,
        HistoryDataset
      >,
    };
  }

  motion(request: MotionRequest): MotionLog {
    if (this.motionRecorder === null) {
      throw new TorvelError("internal", "motion() on a simulation created without motion");
    }
    return this.motionRecorder.read(request, this.now);
  }

  get historyBytes(): number {
    return this.recorder?.bytes ?? 0;
  }
}

function drivenSources(
  nodes: readonly FlowNode[],
  coupling: Coupling | null,
): ReadonlyMap<ObjectId, SourceNode> {
  const out = new Map<ObjectId, SourceNode>();
  for (const id of coupling?.drivenSources ?? []) {
    const node = nodes.find((n) => n.id === id);
    if (!(node instanceof SourceNode)) {
      throw new TorvelError("invalid_input", `driven source ${id} is not a source in the model`);
    }
    out.set(id, node);
  }
  return out;
}

function withMembers(e: Entity): number[] {
  const out = [e.id];
  for (const m of e.members) out.push(...withMembers(m));
  return out;
}
