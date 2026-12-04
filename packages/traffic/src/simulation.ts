import {
  type FixedStepModel,
  MS_PER_TIME_UNIT,
  type SignalLight,
  signalLight,
  type TrackLog,
  TrackRecorder,
} from "@torvel/contracts";
import {
  cumulativeWeights,
  DetMath,
  type Pcg32,
  roundHalfEven,
  sampleTicks,
  substream,
  type TickDistribution,
} from "@torvel/engine";
import { distributionTicks } from "@torvel/model";
import { ballistic, idmAcceleration } from "./idm.ts";
import { type CompiledRoad, compileNetwork, type Lane, type Network } from "./network.ts";
import type { TrafficScenario, VehicleTypeSpec } from "./scenario.ts";

/** How far ahead a driver looks for a leader or a stop line, m. */
const LOOKAHEAD = 250;
/** MOBIL (Kesting, Treiber and Helbing 2007): threshold, safe braking and the pull of a route lane. */
const LC_THRESHOLD = 0.1;
const LC_SAFE_BRAKE = 4;
const ROUTE_BIAS = 1.5;
/** A driver reconsiders its lane once per this many ms, and waits this long after a change. */
const LC_INTERVAL_MS = 1000;
const LC_COOLDOWN_MS = 3000;
/** Lateral display motion of a lane change, ms. */
const LC_DISPLAY_MS = 2000;
/** Gap acceptance is decided within this distance of the stop line, m. */
const DECIDE = 40;
/** A vehicle slower than this is queued (for queue length statistics), m/s. */
const QUEUED = 2;
/** Room beyond the standstill gap s0 that still counts as the same queue, m. */
const QUEUE_GAP = 8;
const PICK = (cum: readonly number[], u: number) => {
  let i = 0;
  while (i < cum.length - 1 && (cum[i] as number) < u) i++;
  return i;
};

interface Vehicle {
  readonly id: number;
  readonly type: VehicleTypeSpec;
  readonly route: readonly number[];
  readonly bornMs: number;
  /** Stops still to make, in route order: [stop index]. */
  readonly stops: number[];
  leg: number;
  lane: number;
  /** Front bumper, m from the lane start. */
  s: number;
  v: number;
  acc: number;
  /** Lateral display offset toward the lane it left at `latAtMs`, m; it fades over LC_DISPLAY_MS. */
  latFrom: number;
  latAtMs: number;
  nextLcMs: number;
  /** Cleared to cross the stop line ahead (gap accepted, or past the amber point). */
  committed: boolean;
  /** Came to rest at a stop sign. */
  halted: boolean;
  /** Dwelling at a curb stop or parked in a lot until this time; -1 when driving. */
  dwellUntil: number;
}

interface CompiledStop {
  readonly id: string;
  readonly road: number;
  readonly at: number;
  readonly kind: "curb" | "lot";
  readonly capacity: number;
  readonly dwell: TickDistribution;
  readonly rng: Pcg32;
  readonly parked: Vehicle[];
  served: number;
  maxParked: number;
}

interface CompiledSource {
  readonly id: string;
  /** Vehicles come only from `release`. */
  readonly driven: boolean;
  readonly rng: Pcg32;
  readonly meanGapMs: number;
  readonly regular: boolean;
  readonly untilMs: number;
  readonly routes: readonly {
    readonly roads: readonly number[];
    readonly stops: readonly number[];
  }[];
  readonly routeCum: readonly number[];
  readonly types: readonly VehicleTypeSpec[];
  readonly typeCum: readonly number[];
  readonly waiting: Vehicle[];
  nextMs: number;
  maxWaiting: number;
}

interface Detector {
  readonly id: string;
  readonly road: number;
  readonly at: number;
  readonly timesMs: number[];
  readonly speeds: number[];
}

interface RoadStats {
  maxQueueM: number;
  maxQueueVehicles: number;
  /** Time the queue reached back to the road's start, ms. */
  spillMs: number;
}

export interface TrafficRunOptions {
  /** Keyframe interval of the track log, ms, rounded to whole steps; 0 records none. */
  readonly trackSampleMs?: number;
  readonly trackCapacity?: number;
  /** How a hybrid run (docs/hybrid-time.md) joins vehicles to the process model. */
  readonly links?: TrafficLinks;
}

/**
 * Hooks for a run that shares its clock with the process model. `onExit` only observes: it
 * is called during `step` and must not call back into the simulation until it returns.
 */
export interface TrafficLinks {
  /** Sources that make no arrivals of their own; `release` sends their vehicles. */
  readonly drivenSources?: readonly string[];
  /** A vehicle left the network at the end of `road`, the last road of its route. */
  readonly onExit?: (road: string, vehicle: number) => void;
}

export interface TrafficResult {
  readonly nowMs: number;
  readonly steps: number;
  readonly entered: number;
  readonly exited: number;
  readonly onNetwork: number;
  readonly travelTimeS: { readonly count: number; readonly mean: number; readonly max: number };
  readonly sources: readonly {
    readonly id: string;
    readonly waiting: number;
    readonly maxWaiting: number;
  }[];
  readonly roads: readonly {
    readonly id: string;
    readonly maxQueueM: number;
    readonly maxQueueVehicles: number;
    /** Seconds the queue filled the whole road (spilling back upstream). */
    readonly spillbackS: number;
  }[];
  readonly detectors: readonly {
    readonly id: string;
    readonly count: number;
    readonly meanSpeed: number;
    readonly timesMs: readonly number[];
  }[];
  readonly stops: readonly {
    readonly id: string;
    readonly served: number;
    readonly maxParked: number;
  }[];
}

/**
 * Road traffic on lanes: Intelligent Driver Model car-following, MOBIL lane
 * changes, signals, yield and stop lines with gap acceptance, curb stops and
 * parking lots. Vehicles enter at sources and leave at the end of their route.
 * Advances on a fixed step (`FixedStepModel`): all accelerations are computed
 * from the state at t, then every vehicle moves (ballistic update).
 */
export class TrafficSimulation implements FixedStepModel {
  readonly stepMs: number;
  nowMs = 0;
  steps = 0;
  private readonly net: Network;
  private readonly scenario: TrafficScenario;
  /** Vehicles on each lane, front first. */
  private readonly onLane: Vehicle[][];
  private readonly sources: CompiledSource[];
  private readonly stops: CompiledStop[];
  private readonly detectors: Detector[];
  private readonly roadStats: RoadStats[];
  private readonly tracks: TrackRecorder | null;
  private readonly durationMs: number;
  private nextId = 0;
  private entered = 0;
  private exited = 0;
  private travelSumMs = 0;
  private travelMaxMs = 0;
  private readonly tmp = new Float64Array(2);
  private readonly links: TrafficLinks;

  constructor(scenario: TrafficScenario, options: TrafficRunOptions = {}) {
    this.scenario = scenario;
    this.stepMs = scenario.stepMs;
    this.durationMs = scenario.duration.value * MS_PER_TIME_UNIT[scenario.duration.unit];
    this.net = compileNetwork(scenario);
    this.onLane = this.net.lanes.map(() => []);
    const types = new Map(scenario.vehicleTypes.map((t) => [t.id, t]));
    const stopIndex = new Map(scenario.stops.map((s, i) => [s.id, i]));
    const road = (id: string) => this.net.roadIndex.get(id) as number;
    this.links = options.links ?? {};
    const driven = new Set(this.links.drivenSources ?? []);
    for (const id of driven)
      if (!scenario.sources.some((src) => src.id === id))
        throw new RangeError(`${id} is not a source of this network`);
    this.sources = scenario.sources.map((src) => {
      const rng = substream(scenario.seed, src.id, "arrivals");
      const meanGapMs = 3_600_000 / src.perHour;
      const regular = src.headway === "regular";
      return {
        id: src.id,
        driven: driven.has(src.id),
        rng,
        meanGapMs,
        regular,
        untilMs: src.until
          ? src.until.value * MS_PER_TIME_UNIT[src.until.unit]
          : Number.POSITIVE_INFINITY,
        routes: src.routes.map((r) => {
          const roads = r.roads.map(road);
          // Stops in the order a vehicle meets them: by road along the route, then position.
          const stops = r.stops
            .map((s) => stopIndex.get(s) as number)
            .map((i) => ({ i, stop: scenario.stops[i] }))
            .sort(
              (a, b) =>
                r.roads.indexOf(a.stop?.road ?? "") - r.roads.indexOf(b.stop?.road ?? "") ||
                (a.stop?.at ?? 0) - (b.stop?.at ?? 0),
            )
            .map(({ i }) => i);
          return { roads, stops };
        }),
        routeCum: cumulativeWeights(src.routes.map((r) => r.weight)),
        types: src.mix.map((m) => types.get(m.type) as VehicleTypeSpec),
        typeCum: cumulativeWeights(src.mix.map((m) => m.weight)),
        waiting: [],
        nextMs: regular ? 0 : gapMs(rng, meanGapMs),
        maxWaiting: 0,
      };
    });
    this.stops = scenario.stops.map((s) => ({
      id: s.id,
      road: road(s.road),
      at: s.at,
      kind: s.kind,
      capacity: s.capacity,
      // The schema rejects dwell times too large to represent.
      dwell: distributionTicks(s.dwell) ?? { kind: "constant", ticks: 0 },
      rng: substream(scenario.seed, s.id, "dwell"),
      parked: [],
      served: 0,
      maxParked: 0,
    }));
    this.detectors = scenario.detectors.map((d) => ({
      id: d.id,
      road: road(d.road),
      at: d.at,
      timesMs: [],
      speeds: [],
    }));
    this.roadStats = this.net.roads.map(() => ({ maxQueueM: 0, maxQueueVehicles: 0, spillMs: 0 }));
    const sample = options.trackSampleMs ?? 0;
    this.tracks =
      sample > 0
        ? new TrackRecorder(this.stepMs, sample, options.trackCapacity ?? 2_000_000)
        : null;
    this.recordFrame();
  }

  run(): TrafficResult {
    while (this.nowMs + this.stepMs <= this.durationMs) this.step();
    return this.result();
  }

  step(): void {
    const dt = this.stepMs / 1000;
    this.arrive();
    this.insert();
    this.unpark();
    for (const lane of this.onLane) for (const v of lane) this.accelerate(v);
    this.changeLanes();
    const before = new Map<Vehicle, { lane: number; s: number }>();
    if (this.detectors.length > 0)
      for (const lane of this.onLane) for (const v of lane) before.set(v, { lane: v.lane, s: v.s });
    for (const lane of this.onLane) {
      for (const v of lane) {
        if (v.dwellUntil >= 0) continue;
        ballistic(v.v, v.acc, dt, this.tmp);
        v.s += this.tmp[0] as number;
        v.v = this.tmp[1] as number;
      }
    }
    this.steps++;
    this.nowMs += this.stepMs;
    this.advanceLanes();
    if (this.detectors.length > 0) this.detect(before);
    this.dwell();
    this.queues();
    if (this.tracks?.due(this.nowMs)) this.recordFrame();
  }

  trackLog(fromMs = 0, toMs?: number): TrackLog | null {
    return this.tracks?.read(fromMs, toMs) ?? null;
  }

  result(): TrafficResult {
    const r3 = (x: number) => Math.round(x * 1000) / 1000;
    let on = 0;
    for (const l of this.onLane) on += l.length;
    for (const s of this.stops) on += s.parked.length;
    return {
      nowMs: this.nowMs,
      steps: this.steps,
      entered: this.entered,
      exited: this.exited,
      onNetwork: on,
      travelTimeS: {
        count: this.exited,
        mean: this.exited === 0 ? 0 : r3(this.travelSumMs / this.exited / 1000),
        max: r3(this.travelMaxMs / 1000),
      },
      sources: this.sources.map((s) => ({
        id: s.id,
        waiting: s.waiting.length,
        maxWaiting: s.maxWaiting,
      })),
      roads: this.net.roads.map((r, i) => {
        const st = this.roadStats[i] as RoadStats;
        return {
          id: r.id,
          maxQueueM: r3(st.maxQueueM),
          maxQueueVehicles: st.maxQueueVehicles,
          spillbackS: r3(st.spillMs / 1000),
        };
      }),
      detectors: this.detectors.map((d) => ({
        id: d.id,
        count: d.timesMs.length,
        meanSpeed:
          d.speeds.length === 0 ? 0 : r3(d.speeds.reduce((a, b) => a + b, 0) / d.speeds.length),
        timesMs: d.timesMs,
      })),
      stops: this.stops.map((s) => ({ id: s.id, served: s.served, maxParked: s.maxParked })),
    };
  }

  // ---------------------------------------------------------------- sources

  /**
   * Sends one vehicle from a driven source now: it picks a route and a type as an arrival
   * would and waits at the source until its first road has room.
   */
  release(source: string): void {
    const src = this.sources.find((x) => x.id === source);
    if (!src?.driven) throw new RangeError(`${source} is not a driven source`);
    this.queue(src, this.nowMs);
    src.maxWaiting = Math.max(src.maxWaiting, src.waiting.length);
  }

  private arrive(): void {
    for (const src of this.sources) {
      if (src.driven) continue;
      while (src.nextMs <= this.nowMs && src.nextMs < src.untilMs) {
        this.queue(src, src.nextMs);
        src.nextMs += src.regular
          ? Math.max(1, roundHalfEven(src.meanGapMs))
          : gapMs(src.rng, src.meanGapMs);
      }
      src.maxWaiting = Math.max(src.maxWaiting, src.waiting.length);
    }
  }

  private queue(src: CompiledSource, bornMs: number): void {
    const route = src.routes[PICK(src.routeCum, src.rng.nextOpen01())] ?? src.routes[0];
    const type = src.types[PICK(src.typeCum, src.rng.nextOpen01())] ?? src.types[0];
    if (route && type)
      src.waiting.push({
        id: this.nextId++,
        type,
        route: route.roads,
        bornMs,
        stops: [...route.stops],
        leg: 0,
        lane: -1,
        s: 0,
        v: 0,
        acc: 0,
        latFrom: 0,
        latAtMs: 0,
        nextLcMs: 0,
        committed: false,
        halted: false,
        dwellUntil: -1,
      });
  }

  /** Puts waiting vehicles on their first road where the gap allows, in arrival order. */
  private insert(): void {
    for (const src of this.sources) {
      while (src.waiting.length > 0) {
        const v = src.waiting[0] as Vehicle;
        if (!this.enter(v, v.route[0] as number, 0, this.desired(v, v.route[0] as number))) break;
        src.waiting.shift();
        this.entered++;
      }
    }
  }

  /**
   * Places `v` with its front at `at + length` on the best lane of `road` (the most
   * room behind it, among lanes that lead on along its route) at the highest
   * speed the gap ahead allows; false if no lane has room.
   */
  private enter(v: Vehicle, road: number, at: number, vWant: number): boolean {
    const r = this.net.roads[road] as CompiledRoad;
    const nextRoad = v.route[v.leg + 1];
    let best = -1;
    let bestGap = -1;
    let bestLead = 0;
    for (const li of r.lanes) {
      const lane = this.net.lanes[li] as Lane;
      if (nextRoad !== undefined && !lane.turns.has(nextRoad) && r.lanes.length > 1) continue;
      const front = at + v.type.length;
      const ahead = this.leaderOnLane(li, front - 1e-9, null);
      const behind = this.followerOnLane(li, front);
      if (behind && front - v.type.length - behind.s < behind.type.s0) continue;
      const gap = ahead ? ahead.gap : Number.POSITIVE_INFINITY;
      if (gap > bestGap) {
        bestGap = gap;
        best = li;
        bestLead = ahead ? ahead.v : vWant;
      }
    }
    if (best < 0 || bestGap < v.type.s0) return false;
    // The fastest speed whose IDM safe gap s0 + vT fits, no faster than the leader or desired.
    const fit = (bestGap - v.type.s0) / v.type.T;
    v.lane = best;
    v.s = at + v.type.length;
    v.v = Math.max(0, Math.min(vWant, bestLead, fit));
    v.committed = false;
    v.halted = false;
    this.place(v);
    return true;
  }

  private place(v: Vehicle): void {
    const list = this.onLane[v.lane] as Vehicle[];
    let i = atOrBehind(list, v.s);
    while (i < list.length && (list[i] as Vehicle).s === v.s && (list[i] as Vehicle).id < v.id) i++;
    list.splice(i, 0, v);
  }

  private unplace(v: Vehicle): void {
    const list = this.onLane[v.lane] as Vehicle[];
    list.splice(list.indexOf(v), 1);
  }

  // ---------------------------------------------------------------- car following

  private desired(v: Vehicle, road: number): number {
    const lane = this.net.lanes[(this.net.roads[road] as CompiledRoad).lanes[0] as number] as Lane;
    return Math.min(v.type.v0, lane.speedLimit);
  }

  /** The vehicle ahead of position s on lane li (same lane only): its gap and speed. */
  private leaderOnLane(
    li: number,
    s: number,
    skip: Vehicle | null,
  ): { gap: number; v: number } | null {
    const list = this.onLane[li] as Vehicle[];
    let i = atOrBehind(list, s) - 1;
    if (i >= 0 && list[i] === skip) i--;
    const o = list[i];
    return o ? { gap: o.s - o.type.length - s, v: o.v } : null;
  }

  private followerOnLane(li: number, s: number): Vehicle | null {
    const list = this.onLane[li] as Vehicle[];
    return list[atOrBehind(list, s)] ?? null;
  }

  /**
   * IDM acceleration of `v` if it were at `s` on lane `li` (its own lane, or a
   * lane it considers), against the nearest of: the vehicle ahead along its route,
   * the stop line when it may not cross, and its next stop on this road.
   */
  private accelerationOn(v: Vehicle, li: number, s: number, skip: Vehicle | null): number {
    const lane = this.net.lanes[li] as Lane;
    const v0 = Math.min(v.type.v0, lane.speedLimit);
    let gap = Number.POSITIVE_INFINITY;
    let vLead = 0;
    // Vehicles ahead, through connectors and onto the next roads of the route.
    let cur = li;
    let offset = 0;
    let leg = v.leg;
    let pos = s;
    while (offset < LOOKAHEAD) {
      const ahead = this.leaderOnLane(cur, pos, skip ?? v);
      if (ahead) {
        if (ahead.gap + offset < gap) {
          gap = ahead.gap + offset;
          vLead = ahead.v;
        }
        break;
      }
      const l = this.net.lanes[cur] as Lane;
      if (!l.connector) {
        const block = this.mustStop(v, l, leg, offset + l.length - pos);
        if (block !== null) {
          if (block < gap) {
            gap = block;
            vLead = 0;
          }
          break;
        }
      }
      const next = this.nextLane(l, v.route, leg);
      if (next === null) break;
      offset += l.length - pos;
      pos = 0;
      if (!l.connector) leg++;
      cur = next;
    }
    // A pending stop on this road: stop with the front at the stop's position.
    const stop = this.nextStopOn(v, lane);
    if (stop && stop.at >= s - 1) {
      const g = stop.at + v.type.s0 - s;
      if (g < gap) {
        gap = g;
        vLead = 0;
      }
    }
    return gap === Number.POSITIVE_INFINITY
      ? idmAcceleration(v.type, v0, v.v, 1e9, v.v)
      : idmAcceleration(v.type, v0, v.v, gap, vLead);
  }

  /** The lane after `l` on a route at leg `leg`, or null at the end of the route. */
  private nextLane(l: Lane, route: readonly number[], leg: number): number | null {
    if (l.connector) return l.next;
    const nextRoad = route[leg + 1];
    if (nextRoad === undefined) return null;
    return l.turns.get(nextRoad) ?? null;
  }

  /**
   * Distance to a stop line `dist` m ahead that `v` must not cross now, or null if
   * it may: the road ends here (wrong lane for its next road), a red or amber signal,
   * or a yield or stop line whose gap it has not accepted.
   */
  private mustStop(v: Vehicle, l: Lane, leg: number, dist: number): number | null {
    const nextRoad = v.route[leg + 1];
    if (nextRoad === undefined) return null;
    if (!l.turns.has(nextRoad)) return dist;
    // A line further along the route is read as it stands; only the line of the
    // vehicle's own road is decided by it (amber, gap acceptance).
    if (leg !== v.leg) return this.controlBlocks(l, null, dist);
    return v.committed ? null : this.controlBlocks(l, v, dist);
  }

  private controlBlocks(l: Lane, v: Vehicle | null, dist: number): number | null {
    const road = this.scenario.roads[l.road];
    const end = road?.end;
    if (!end || end.kind === "none") return null;
    if (end.kind === "signal") {
      const state = this.signalState(end.signal, road.id);
      if (state === "green") return null;
      if (state === "amber" && v && dist < (v.v * v.v) / (2 * v.type.b)) return null;
      return dist;
    }
    // Yield or stop: only the driver at the head decides; others queue behind it.
    if (!v) return dist;
    if (end.kind === "stop" && !v.halted) return dist;
    if (dist > DECIDE) return dist;
    return this.gapFree(end.to, end.criticalGap) ? null : dist;
  }

  /** Whether no priority vehicle is within `critical` seconds of the junction, or in it. */
  private gapFree(to: readonly string[], critical: number): boolean {
    for (const id of to) {
      const ri = this.net.roadIndex.get(id) as number;
      for (const c of this.net.connectorsFrom[ri] ?? [])
        if ((this.onLane[c] as Vehicle[]).length > 0) return false;
      const r = this.net.roads[ri] as CompiledRoad;
      for (const li of r.lanes) {
        for (const o of this.onLane[li] as Vehicle[]) {
          const d = r.length - o.s;
          if (d < 0) continue;
          if (d / Math.max(o.v, 0.5) < critical) return false;
        }
      }
    }
    return true;
  }

  private signalState(id: string, road: string): SignalLight {
    const sig = this.scenario.signals.find((s) => s.id === id);
    return sig ? signalLight(sig, road, this.nowMs) : "red";
  }

  private nextStopOn(v: Vehicle, lane: Lane): CompiledStop | null {
    if (lane.connector) return null;
    const first = v.stops[0];
    if (first === undefined) return null;
    const stop = this.stops[first] as CompiledStop;
    return stop.road === lane.road && v.route[v.leg] === lane.road ? stop : null;
  }

  private accelerate(v: Vehicle): void {
    if (v.dwellUntil >= 0) {
      v.acc = 0;
      return;
    }
    v.acc = this.accelerationOn(v, v.lane, v.s, null);
  }

  // ---------------------------------------------------------------- lane changes

  /** MOBIL with a route bias, one decision per driver per second, applied in lane order. */
  private changeLanes(): void {
    const movers: Vehicle[] = [];
    for (const lane of this.onLane) {
      for (const v of lane) {
        if (v.dwellUntil >= 0 || v.committed || this.nowMs < v.nextLcMs) continue;
        if ((v.id * 97 + this.nowMs) % LC_INTERVAL_MS >= this.stepMs) continue;
        movers.push(v);
      }
    }
    for (const v of movers) {
      const lane = this.net.lanes[v.lane] as Lane;
      if (lane.connector) continue;
      const road = this.net.roads[lane.road] as CompiledRoad;
      if (road.lanes.length < 2) continue;
      let best = 0;
      let target = -1;
      for (const dir of [-1, 1]) {
        const no = lane.laneNo + dir;
        if (no < 0 || no >= road.lanes.length) continue;
        const gain = this.incentive(v, lane, this.net.lanes[road.lanes[no] as number] as Lane);
        if (gain !== null && gain > best) {
          best = gain;
          target = road.lanes[no] as number;
        }
      }
      if (target < 0) continue;
      const from = this.net.lanes[v.lane] as Lane;
      const to = this.net.lanes[target] as Lane;
      this.unplace(v);
      v.latFrom = from.offset - to.offset;
      v.latAtMs = this.nowMs;
      v.lane = target;
      v.nextLcMs = this.nowMs + LC_COOLDOWN_MS;
      this.place(v);
      v.acc = this.accelerationOn(v, target, v.s, null);
    }
  }

  /** MOBIL's incentive minus its threshold for moving `v` from `from` to `to`, or null if unsafe. */
  private incentive(v: Vehicle, from: Lane, to: Lane): number | null {
    // Room: no overlap with the vehicles around the target spot.
    const lead = this.leaderOnLane(to.index, v.s - 1e-9, v);
    if (lead && lead.gap < 0.5) return null;
    const newF = this.followerOnLane(to.index, v.s);
    if (newF && v.s - v.type.length - newF.s < 0.5) return null;
    const aNew = this.accelerationOn(v, to.index, v.s, null);
    let politeGain = 0;
    if (newF) {
      const before = newF.acc;
      // The new follower's acceleration with v cut in ahead of it.
      const gap = v.s - v.type.length - newF.s;
      const after = idmAcceleration(
        newF.type,
        Math.min(newF.type.v0, to.speedLimit),
        newF.v,
        gap,
        v.v,
      );
      if (after < -LC_SAFE_BRAKE) return null;
      politeGain += after - before;
    }
    const oldF = this.followerBehind(v);
    if (oldF) {
      const before = oldF.acc;
      const after = this.accelerationOn(oldF, oldF.lane, oldF.s, v);
      politeGain += after - before;
    }
    const nextRoad = v.route[v.leg + 1];
    let bias = 0;
    if (nextRoad !== undefined) {
      const fromOk = from.turns.has(nextRoad);
      const toOk = to.turns.has(nextRoad);
      if (toOk && !fromOk) bias = ROUTE_BIAS;
      if (fromOk && !toOk) bias = -ROUTE_BIAS * 4;
    }
    return aNew - v.acc + v.type.politeness * politeGain + bias - LC_THRESHOLD;
  }

  private followerBehind(v: Vehicle): Vehicle | null {
    const list = this.onLane[v.lane] as Vehicle[];
    const i = list.indexOf(v);
    return list[i + 1] ?? null;
  }

  // ---------------------------------------------------------------- moving on

  /** Carries vehicles past lane ends onto the next lane of their route, or off the network. */
  private advanceLanes(): void {
    const moved: Vehicle[] = [];
    for (let li = 0; li < this.onLane.length; li++) {
      const list = this.onLane[li] as Vehicle[];
      while (list.length > 0) {
        const v = list[0] as Vehicle;
        const lane = this.net.lanes[li] as Lane;
        if (v.s < lane.length) break;
        list.shift();
        moved.push(v);
      }
    }
    for (const v of moved) {
      for (;;) {
        const lane = this.net.lanes[v.lane] as Lane;
        if (v.s < lane.length) break;
        const next = this.nextLane(lane, v.route, v.leg);
        if (next === null) {
          // The end of the route: the vehicle leaves.
          const travel = this.nowMs - v.bornMs;
          this.exited++;
          this.travelSumMs += travel;
          this.travelMaxMs = Math.max(this.travelMaxMs, travel);
          v.lane = -1;
          const last = v.route[v.route.length - 1] as number;
          this.links.onExit?.((this.net.roads[last] as CompiledRoad).id, v.id);
          break;
        }
        v.s -= lane.length;
        if (!lane.connector) v.leg++;
        v.lane = next;
        v.committed = false;
        v.halted = false;
      }
      if (v.lane >= 0) this.place(v);
    }
    for (const list of this.onLane) list.sort((a, b) => b.s - a.s || a.id - b.id);
    // Commitments and stop-sign halts for the next decision.
    for (const list of this.onLane) {
      for (const v of list) {
        const lane = this.net.lanes[v.lane] as Lane;
        if (lane.connector || v.committed) continue;
        const dist = lane.length - v.s;
        if (v.v < 0.1 && dist < v.type.s0 + 3) v.halted = true;
        const road = this.scenario.roads[lane.road];
        const end = road?.end;
        if (!road || !end || end.kind === "none") continue;
        if (this.mustStop(v, lane, v.leg, dist) !== null) continue;
        // Allowed through at the line, or too close to stop on amber: it goes, and will
        // not stop in the junction if the light changes.
        const amber = end.kind === "signal" && this.signalState(end.signal, road.id) === "amber";
        if (amber || dist < v.type.s0 + 1) v.committed = true;
      }
    }
  }

  private detect(before: Map<Vehicle, { lane: number; s: number }>): void {
    for (const d of this.detectors) {
      for (const li of (this.net.roads[d.road] as CompiledRoad).lanes) {
        for (const v of this.onLane[li] as Vehicle[]) {
          const b = before.get(v);
          if (b && b.lane === li && b.s < d.at && v.s >= d.at) {
            d.timesMs.push(this.nowMs);
            d.speeds.push(v.v);
          }
        }
      }
      // Vehicles that left the road in this step past a detector at its very end.
      for (const [v, b] of before) {
        const lane = this.net.lanes[b.lane] as Lane;
        if (lane.connector || lane.road !== d.road || v.lane === b.lane) continue;
        if (b.s < d.at && (v.lane < 0 || (this.net.lanes[v.lane] as Lane).road !== d.road)) {
          d.timesMs.push(this.nowMs);
          d.speeds.push(v.v);
        }
      }
    }
    // Every crossing in this step is stamped nowMs, so each log stays in time order as it grows.
  }

  /** Curb stops and parking lots: arrivals, dwell ends. */
  private dwell(): void {
    for (const list of this.onLane) {
      for (const v of [...list]) {
        if (v.dwellUntil >= 0) {
          if (this.nowMs >= v.dwellUntil) {
            v.dwellUntil = -1;
            v.stops.shift();
          }
          continue;
        }
        const lane = this.net.lanes[v.lane] as Lane;
        const stop = this.nextStopOn(v, lane);
        if (!stop || v.v > 0.2 || Math.abs(v.s - stop.at) > 1.5) continue;
        stop.served++;
        if (stop.kind === "curb") {
          v.dwellUntil = this.nowMs + sampleTicks(stop.dwell, stop.rng);
          v.v = 0;
          continue;
        }
        if (stop.parked.length >= stop.capacity) {
          // A full lot: drive on without stopping.
          v.stops.shift();
          stop.served--;
          continue;
        }
        this.unplace(v);
        v.dwellUntil = this.nowMs + sampleTicks(stop.dwell, stop.rng);
        stop.parked.push(v);
        stop.maxParked = Math.max(stop.maxParked, stop.parked.length);
      }
    }
  }

  /** Parked vehicles whose time is up merge back at the lot when the gap allows. */
  private unpark(): void {
    for (const stop of this.stops) {
      for (const v of [...stop.parked]) {
        if (this.nowMs < v.dwellUntil) continue;
        const road = stop.road;
        if (!this.enter(v, road, Math.max(0, stop.at - v.type.length), 0)) continue;
        v.dwellUntil = -1;
        v.stops.shift();
        stop.parked.splice(stop.parked.indexOf(v), 1);
      }
    }
  }

  private queues(): void {
    this.net.roads.forEach((r, ri) => {
      const st = this.roadStats[ri] as RoadStats;
      let worst = 0;
      let count = 0;
      for (const li of r.lanes) {
        const list = this.onLane[li] as Vehicle[];
        let n = 0;
        let rear = r.length;
        // Front first: standing vehicles, each within QUEUE_GAP of the one ahead (the
        // first of the stop line), make one queue; a gap or a moving vehicle ends it.
        for (const v of list) {
          if (v.v >= QUEUED || rear - v.s > v.type.s0 + QUEUE_GAP) break;
          n++;
          rear = v.s - v.type.length;
        }
        if (n > 0 && r.length - rear > worst) {
          worst = r.length - rear;
          count = n;
        }
      }
      if (worst > st.maxQueueM) {
        st.maxQueueM = worst;
        st.maxQueueVehicles = count;
      }
      if (count > 0 && worst >= r.length - 5) st.spillMs += this.stepMs;
    });
  }

  private recordFrame(): void {
    const t = this.tracks;
    if (!t?.beginFrame(this.nowMs)) return;
    const all: Vehicle[] = [];
    for (const l of this.onLane) for (const v of l) all.push(v);
    all.sort((a, b) => a.id - b.id);
    for (const v of all) {
      const lane = this.net.lanes[v.lane] as Lane;
      const age = this.nowMs - v.latAtMs;
      const lat = age >= LC_DISPLAY_MS ? 0 : v.latFrom * (1 - age / LC_DISPLAY_MS);
      // The vehicle's centre, shifted toward the lane it is leaving while it changes.
      lane.path.at(Math.max(0, v.s - v.type.length / 2), lane.offset + lat, this.tmp);
      t.row(v.id, this.tmp[0] as number, this.tmp[1] as number, lane.connector ? -1 : lane.laneNo);
    }
    t.endFrame();
  }
}

/** In a lane's list (front first, by falling s), the first index whose vehicle is at or behind s. */
function atOrBehind(list: readonly Vehicle[], s: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((list[mid] as Vehicle).s > s) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function gapMs(rng: Pcg32, mean: number): number {
  return Math.max(1, roundHalfEven(-mean * DetMath.log(rng.nextOpen01())));
}
