import {
  type FixedStepModel,
  MS_PER_TIME_UNIT,
  type TrackLog,
  TrackRecorder,
} from "@torvel/contracts";
import {
  DetMath,
  normalQuantile,
  type Pcg32,
  roundHalfEven,
  sampleTicks,
  substream,
  type TickDistribution,
} from "@torvel/engine";
import { distributionTicks } from "@torvel/model";
import { Crowd, DEFAULT_SOCIAL_FORCE, type SocialForce } from "./crowd.ts";
import { DensityMap, type DensityResult } from "./density.ts";
import { FloorField, walkableGrid } from "./floor-field.ts";
import {
  type Box,
  boxOf,
  crosses,
  insidePolygon,
  type Point,
  type Segment,
  segmentsOf,
} from "./geometry.ts";
import type { PedArea, PedScenario } from "./scenario.ts";

/** Walkers stand this far from walls in the floor field (about a body radius). */
const CLEARANCE = 0.2;
/** Steer straight at a point target (a queue place, a server) when this close, m. */
const DIRECT = 4;
/** Speed toward a point target is capped at distance / ARRIVE_S, so walkers stop on it. */
const ARRIVE_S = 0.6;
const PLACE_ATTEMPTS = 12;
/** Most grid cells a floor field may have; larger sites get a coarser grid. */
const MAX_CELLS = 2_000_000;

/** Walker states, also written to the track log's `lane` column for the view. */
const WalkerState = {
  walking: 0,
  queueing: 1,
  toServer: 2,
  inService: 3,
  dwelling: 4,
} as const;
type State = (typeof WalkerState)[keyof typeof WalkerState];

interface Walker {
  readonly id: number;
  readonly source: number;
  readonly bornMs: number;
  leg: number;
  state: State;
  untilMs: number;
  /** When it joined its current service line. */
  joinedMs: number;
  server: number;
}

interface CompiledArea {
  readonly area: PedArea;
  readonly field: FloorField;
  readonly dwell: TickDistribution | null;
  readonly rng: Pcg32;
}

interface Service {
  readonly areaIndex: number;
  readonly line: number[];
  readonly busy: (number | null)[];
  readonly headX: number;
  readonly headY: number;
  readonly ux: number;
  readonly uy: number;
  readonly spacing: number;
  readonly servers: readonly Point[];
  served: number;
  waitSumMs: number;
  waitMaxMs: number;
  maxLine: number;
}

interface CompiledSource {
  readonly id: string;
  readonly polygon: readonly Point[];
  readonly box: Box;
  readonly route: readonly number[];
  readonly rng: Pcg32;
  readonly speedMean: number;
  readonly speedSd: number;
  /** Mean interarrival ms (rate sources), or null for a batch. */
  readonly meanGapMs: number | null;
  readonly untilMs: number;
  nextMs: number;
  pending: number;
}

interface Counter {
  readonly id: string;
  readonly line: Segment;
  forward: number;
  backward: number;
  readonly times: number[];
}

export interface PedRunOptions {
  /** Keyframe interval of the track log, ms, rounded to whole steps; 0 records none. */
  readonly trackSampleMs?: number;
  /** Most track rows kept; later frames are dropped and the log says `complete: false`. */
  readonly trackCapacity?: number;
  readonly forces?: SocialForce;
  /** How a hybrid run (docs/hybrid-time.md) joins walkers to the process model. */
  readonly links?: PedLinks;
}

/**
 * Hooks for a run that shares its clock with the process model. Hooks only observe: they
 * are called during `step` and must not call back into the simulation until it returns.
 */
export interface PedLinks {
  /**
   * Service areas whose service the process model gives: a walker who reaches a server
   * there stands at it until `finishService`, instead of for the area's service time.
   */
  readonly heldAreas?: readonly string[];
  /** A walker reached a server of a held area. */
  readonly onServe?: (area: string, walker: number) => void;
  /** A walker left through the exit at the end of its route. */
  readonly onExit?: (source: string, walker: number) => void;
}

export interface PedResult {
  readonly nowMs: number;
  readonly steps: number;
  readonly spawned: number;
  readonly exited: number;
  readonly inside: number;
  /** Walkers due to appear who found no free spot yet. */
  readonly waitingToEnter: number;
  readonly travelTimeS: { readonly count: number; readonly mean: number; readonly max: number };
  readonly services: readonly {
    readonly id: string;
    readonly served: number;
    readonly meanWaitS: number;
    readonly maxWaitS: number;
    readonly maxLine: number;
    readonly line: number;
  }[];
  readonly counters: readonly {
    readonly id: string;
    readonly forward: number;
    readonly backward: number;
    /** Crossing times (forward and back), ms, in order. */
    readonly timesMs: readonly number[];
  }[];
  readonly density: DensityResult;
}

/**
 * Pedestrians in continuous space: social force walkers (crowd.ts) steered by
 * floor fields (floor-field.ts) through route legs: goals, waits, services with
 * a FIFO line, and exits. Advances on a fixed step (`FixedStepModel`).
 */
export class PedSimulation implements FixedStepModel {
  readonly stepMs: number;
  nowMs = 0;
  steps = 0;
  private readonly crowd: Crowd;
  private readonly areas: CompiledArea[];
  private readonly services = new Map<number, Service>();
  private readonly sources: CompiledSource[];
  private readonly counters: Counter[];
  private readonly density: DensityMap;
  private readonly tracks: TrackRecorder | null;
  private readonly walkers: (Walker | undefined)[] = [];
  private slotOf = new Int32Array(1024);
  private nextId = 0;
  private exited = 0;
  private travelSumMs = 0;
  private travelMaxMs = 0;
  private readonly durationMs: number;
  private readonly dir = new Float64Array(2);
  private readonly held: ReadonlySet<number>;
  private readonly links: PedLinks;
  private prevX = new Float64Array(64);
  private prevY = new Float64Array(64);

  constructor(scenario: PedScenario, options: PedRunOptions = {}) {
    this.stepMs = scenario.stepMs;
    this.durationMs = scenario.duration.value * MS_PER_TIME_UNIT[scenario.duration.unit];
    const walls = segmentsOf(scenario.walls);
    const world = worldBox(scenario);
    this.crowd = new Crowd(
      options.forces ?? DEFAULT_SOCIAL_FORCE,
      { ...world, periodicX: false },
      walls,
    );
    const area = (world.maxX - world.minX) * (world.maxY - world.minY);
    const h = Math.max(0.2, Math.sqrt(area / MAX_CELLS));
    const grid = walkableGrid(world, h, walls, CLEARANCE);
    const seed = scenario.seed;
    this.areas = scenario.areas.map((a) => ({
      area: a,
      field: new FloorField(
        grid,
        a.kind === "service" ? square(a.queue.head, Math.max(h, 0.3)) : a.polygon,
      ),
      dwell:
        a.kind === "wait" ? ticks(a.dwell) : a.kind === "service" ? ticks(a.serviceTime) : null,
      rng: substream(seed, a.id, "dwell"),
    }));
    scenario.areas.forEach((a, i) => {
      if (a.kind !== "service") return;
      const dx = a.queue.toward[0] - a.queue.head[0];
      const dy = a.queue.toward[1] - a.queue.head[1];
      const n = Math.sqrt(dx * dx + dy * dy);
      this.services.set(i, {
        areaIndex: i,
        line: [],
        busy: a.servers.map(() => null),
        headX: a.queue.head[0],
        headY: a.queue.head[1],
        ux: dx / n,
        uy: dy / n,
        spacing: a.queue.spacing,
        servers: a.servers,
        served: 0,
        waitSumMs: 0,
        waitMaxMs: 0,
        maxLine: 0,
      });
    });
    const areaIndex = new Map(scenario.areas.map((a, i) => [a.id, i]));
    this.links = options.links ?? {};
    this.held = new Set(
      (this.links.heldAreas ?? []).map((id) => {
        const i = areaIndex.get(id);
        if (i === undefined || !this.services.has(i))
          throw new RangeError(`${id} is not a service area of this space`);
        return i;
      }),
    );
    this.sources = scenario.sources.map((s) => {
      const rng = substream(seed, s.id, "arrivals");
      const meanGapMs = s.arrivals.kind === "rate" ? 3_600_000 / s.arrivals.perHour : null;
      const until =
        s.arrivals.kind === "rate" && s.arrivals.until
          ? s.arrivals.until.value * MS_PER_TIME_UNIT[s.arrivals.until.unit]
          : Number.POSITIVE_INFINITY;
      return {
        id: s.id,
        polygon: s.polygon,
        box: boxOf(s.polygon),
        route: s.route.map((r) => areaIndex.get(r) ?? 0),
        rng,
        speedMean: s.speed.mean,
        speedSd: s.speed.sd,
        meanGapMs,
        untilMs: until,
        nextMs: meanGapMs === null ? 0 : exponentialMs(rng, meanGapMs),
        pending: s.arrivals.kind === "batch" ? s.arrivals.count : 0,
      };
    });
    this.counters = scenario.counters.map((c) => ({
      id: c.id,
      line: { ax: c.from[0], ay: c.from[1], bx: c.to[0], by: c.to[1] },
      forward: 0,
      backward: 0,
      times: [],
    }));
    this.density = new DensityMap(world, scenario.densityCell);
    const sample = options.trackSampleMs ?? 0;
    this.tracks =
      sample > 0
        ? new TrackRecorder(this.stepMs, sample, options.trackCapacity ?? 2_000_000)
        : null;
    this.recordFrame();
  }

  /** Runs to the scenario's duration. */
  run(): PedResult {
    while (this.nowMs + this.stepMs <= this.durationMs) this.step();
    return this.result();
  }

  step(): void {
    const dt = this.stepMs / 1000;
    this.spawn();
    this.steer();
    this.serve();
    const c = this.crowd;
    if (this.prevX.length < c.count) {
      this.prevX = new Float64Array(c.x.length);
      this.prevY = new Float64Array(c.x.length);
    }
    this.prevX.set(c.x.subarray(0, c.count));
    this.prevY.set(c.y.subarray(0, c.count));
    c.step(dt);
    this.steps++;
    this.nowMs += this.stepMs;
    this.count();
    this.density.add(c, this.nowMs);
    this.leave();
    if (this.tracks?.due(this.nowMs)) this.recordFrame();
  }

  /**
   * Ends the service of a walker standing at a server of a held area: it walks on to its
   * next leg from the next step.
   */
  finishService(walker: number): void {
    const w = this.walkers[walker];
    if (w?.state !== WalkerState.inService || w.untilMs !== Number.POSITIVE_INFINITY)
      throw new RangeError(`walker ${walker} is not waiting at a held server`);
    w.untilMs = this.nowMs;
  }

  trackLog(fromMs = 0, toMs?: number): TrackLog | null {
    return this.tracks?.read(fromMs, toMs) ?? null;
  }

  result(): PedResult {
    const services = [...this.services.values()].map((s) => ({
      id: (this.areas[s.areaIndex] as CompiledArea).area.id,
      served: s.served,
      meanWaitS: s.served === 0 ? 0 : round3(s.waitSumMs / s.served / 1000),
      maxWaitS: round3(s.waitMaxMs / 1000),
      maxLine: s.maxLine,
      line: s.line.length,
    }));
    return {
      nowMs: this.nowMs,
      steps: this.steps,
      spawned: this.nextId,
      exited: this.exited,
      inside: this.crowd.count,
      waitingToEnter: this.sources.reduce((n, s) => n + s.pending, 0),
      travelTimeS: {
        count: this.exited,
        mean: this.exited === 0 ? 0 : round3(this.travelSumMs / this.exited / 1000),
        max: round3(this.travelMaxMs / 1000),
      },
      services,
      counters: this.counters.map((c) => ({
        id: c.id,
        forward: c.forward,
        backward: c.backward,
        timesMs: c.times,
      })),
      density: this.density.result(),
    };
  }

  // ------------------------------------------------------------------ spawning

  private spawn(): void {
    for (let si = 0; si < this.sources.length; si++) {
      const s = this.sources[si] as CompiledSource;
      if (s.meanGapMs !== null) {
        while (s.nextMs <= this.nowMs && s.nextMs < s.untilMs) {
          s.pending++;
          s.nextMs += exponentialMs(s.rng, s.meanGapMs);
        }
      }
      while (s.pending > 0 && this.place(si, s)) s.pending--;
    }
  }

  private place(si: number, s: CompiledSource): boolean {
    const c = this.crowd;
    const radius = 0.2 + 0.05 * s.rng.nextOpen01();
    const z = normalQuantile(s.rng.nextOpen01());
    const speed = Math.max(0.2, s.speedMean + s.speedSd * Math.max(-2, Math.min(2, z)));
    for (let attempt = 0; attempt < PLACE_ATTEMPTS; attempt++) {
      const x = s.box.minX + (s.box.maxX - s.box.minX) * s.rng.nextOpen01();
      const y = s.box.minY + (s.box.maxY - s.box.minY) * s.rng.nextOpen01();
      if (!insidePolygon(s.polygon, x, y) || !this.free(x, y, radius)) continue;
      const id = this.nextId++;
      const slot = c.add(id, x, y, speed, radius);
      if (id >= this.slotOf.length) {
        const g = new Int32Array(this.slotOf.length * 2);
        g.set(this.slotOf);
        this.slotOf = g;
      }
      this.slotOf[id] = slot;
      const w: Walker = {
        id,
        source: si,
        bornMs: this.nowMs,
        leg: 0,
        state: WalkerState.walking,
        untilMs: 0,
        joinedMs: 0,
        server: -1,
      };
      this.walkers[id] = w;
      this.startLeg(w);
      return true;
    }
    return false;
  }

  private free(x: number, y: number, r: number): boolean {
    const c = this.crowd;
    for (let j = 0; j < c.count; j++) {
      const dx = x - (c.x[j] as number);
      const dy = y - (c.y[j] as number);
      const rr = r + (c.radius[j] as number);
      if (dx * dx + dy * dy < rr * rr) return false;
    }
    return true;
  }

  // ------------------------------------------------------------------ route legs

  private legArea(w: Walker): number {
    const src = this.sources[w.source] as CompiledSource;
    return src.route[w.leg] as number;
  }

  private startLeg(w: Walker): void {
    w.state = WalkerState.walking;
    const ai = this.legArea(w);
    const service = this.services.get(ai);
    if (service) {
      service.line.push(w.id);
      service.maxLine = Math.max(service.maxLine, service.line.length);
      w.state = WalkerState.queueing;
      w.joinedMs = this.nowMs;
    }
  }

  private nextLeg(w: Walker): void {
    w.leg++;
    this.startLeg(w);
  }

  /** Sets every walker's desired direction and speed, and moves it through its leg. */
  private steer(): void {
    const c = this.crowd;
    for (let i = 0; i < c.count; i++) {
      const w = this.walkers[c.id[i] as number] as Walker;
      const x = c.x[i] as number;
      const y = c.y[i] as number;
      const ai = this.legArea(w);
      const a = this.areas[ai] as CompiledArea;
      const free = c.freeSpeed[i] as number;
      switch (w.state) {
        case WalkerState.walking: {
          if (insidePolygon(a.area.polygon, x, y) && a.area.kind !== "exit") {
            if (a.area.kind === "wait") {
              w.state = WalkerState.dwelling;
              w.untilMs = this.nowMs + this.sample(a);
              this.stand(i);
              continue;
            }
            this.nextLeg(w);
            continue;
          }
          a.field.direction(x, y, this.dir);
          this.head(i, this.dir[0] as number, this.dir[1] as number, free);
          break;
        }
        case WalkerState.dwelling:
        case WalkerState.inService: {
          if (this.nowMs >= w.untilMs) {
            if (w.state === WalkerState.inService) this.release(ai, w);
            this.nextLeg(w);
          }
          this.stand(i);
          break;
        }
        case WalkerState.queueing: {
          const s = this.services.get(ai) as Service;
          const k = s.line.indexOf(w.id);
          this.toward(i, s.headX + s.ux * s.spacing * k, s.headY + s.uy * s.spacing * k, a, free);
          break;
        }
        case WalkerState.toServer: {
          const s = this.services.get(ai) as Service;
          const [sx, sy] = s.servers[w.server] as Point;
          const dx = sx - x;
          const dy = sy - y;
          if (dx * dx + dy * dy < 0.3 * 0.3) {
            w.state = WalkerState.inService;
            if (this.held.has(ai)) {
              w.untilMs = Number.POSITIVE_INFINITY;
              this.links.onServe?.(a.area.id, w.id);
            } else w.untilMs = this.nowMs + this.sample(a);
            this.stand(i);
          } else this.toward(i, sx, sy, a, free);
          break;
        }
      }
    }
  }

  /** Hands free servers to the walkers at the head of each line, in line order. */
  private serve(): void {
    const c = this.crowd;
    for (const s of this.services.values()) {
      while (s.line.length > 0) {
        const server = s.busy.indexOf(null);
        if (server < 0) break;
        const id = s.line[0] as number;
        const slot = this.slotOf[id] as number;
        const dx = (c.x[slot] as number) - s.headX;
        const dy = (c.y[slot] as number) - s.headY;
        if (dx * dx + dy * dy > 1) break;
        s.line.shift();
        s.busy[server] = id;
        const w = this.walkers[id] as Walker;
        const waited = this.nowMs - w.joinedMs;
        s.served++;
        s.waitSumMs += waited;
        s.waitMaxMs = Math.max(s.waitMaxMs, waited);
        w.state = WalkerState.toServer;
        w.server = server;
      }
    }
  }

  private release(ai: number, w: Walker): void {
    const s = this.services.get(ai) as Service;
    s.busy[w.server] = null;
    w.server = -1;
  }

  private sample(a: CompiledArea): number {
    return a.dwell === null ? 0 : sampleTicks(a.dwell, a.rng);
  }

  private head(i: number, ex: number, ey: number, speed: number): void {
    const c = this.crowd;
    c.ex[i] = ex;
    c.ey[i] = ey;
    c.speed[i] = ex === 0 && ey === 0 ? 0 : speed;
  }

  private stand(i: number): void {
    this.head(i, 0, 0, 0);
  }

  /** Straight at (tx, ty) when close, by the floor field otherwise; slows to stop on it. */
  private toward(i: number, tx: number, ty: number, a: CompiledArea, free: number): void {
    const c = this.crowd;
    const dx = tx - (c.x[i] as number);
    const dy = ty - (c.y[i] as number);
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d < 0.05) {
      this.stand(i);
      return;
    }
    if (d < DIRECT) {
      this.head(i, dx / d, dy / d, Math.min(free, d / ARRIVE_S));
      return;
    }
    a.field.direction(c.x[i] as number, c.y[i] as number, this.dir);
    this.head(i, this.dir[0] as number, this.dir[1] as number, free);
  }

  // ------------------------------------------------------------------ after the move

  private count(): void {
    if (this.counters.length === 0) return;
    const c = this.crowd;
    for (let i = 0; i < c.count; i++) {
      for (const k of this.counters) {
        const dir = crosses(
          k.line,
          this.prevX[i] as number,
          this.prevY[i] as number,
          c.x[i] as number,
          c.y[i] as number,
        );
        if (dir === 0) continue;
        if (dir > 0) k.forward++;
        else k.backward++;
        k.times.push(this.nowMs);
      }
    }
  }

  private leave(): void {
    const c = this.crowd;
    for (let i = c.count - 1; i >= 0; i--) {
      const w = this.walkers[c.id[i] as number] as Walker;
      const a = this.areas[this.legArea(w)] as CompiledArea;
      if (
        a.area.kind !== "exit" ||
        !insidePolygon(a.area.polygon, c.x[i] as number, c.y[i] as number)
      )
        continue;
      const travel = this.nowMs - w.bornMs;
      this.exited++;
      this.travelSumMs += travel;
      this.travelMaxMs = Math.max(this.travelMaxMs, travel);
      this.walkers[w.id] = undefined;
      this.links.onExit?.((this.sources[w.source] as CompiledSource).id, w.id);
      const moved = c.remove(i);
      if (moved !== i) this.slotOf[c.id[i] as number] = i;
    }
  }

  private recordFrame(): void {
    const t = this.tracks;
    if (!t?.beginFrame(this.nowMs)) return;
    const c = this.crowd;
    const order = Array.from({ length: c.count }, (_, i) => i).sort(
      (p, q) => (c.id[p] as number) - (c.id[q] as number),
    );
    for (const i of order) {
      const w = this.walkers[c.id[i] as number] as Walker;
      t.row(w.id, c.x[i] as number, c.y[i] as number, w.state);
    }
    t.endFrame();
  }
}

function ticks(d: Parameters<typeof distributionTicks>[0]): TickDistribution {
  // The scenario schema rejects distributions whose ticks are unrepresentable.
  return distributionTicks(d) ?? { kind: "constant", ticks: 0 };
}

function exponentialMs(rng: Pcg32, mean: number): number {
  return Math.max(1, roundHalfEven(-mean * DetMath.log(rng.nextOpen01())));
}

function square([x, y]: Point, half: number): Point[] {
  return [
    [x - half, y - half],
    [x + half, y - half],
    [x + half, y + half],
    [x - half, y + half],
  ];
}

function worldBox(s: PedScenario): Box {
  const pts: Point[] = [
    ...s.walls.flat(),
    ...s.areas.flatMap((a) =>
      a.kind === "service" ? [...a.polygon, ...a.servers, a.queue.head] : a.polygon,
    ),
    ...s.sources.flatMap((x) => x.polygon),
  ];
  const b = boxOf(pts);
  const m = 1;
  return { minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m };
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}
