import { BLOCK_STATES } from "@torvel/ui";
import { sampleSeconds } from "../distribution.ts";
import { travelSeconds } from "../geometry.ts";
import type {
  Block,
  BlockLive,
  BlockState,
  Connection,
  EntityLive,
  LogEntry,
  LogLevel,
  ModelDocument,
  ObjectId,
  PortId,
  RunFrame,
  RunSpeed,
  RunStatus,
} from "../types.ts";
import { mulberry32 } from "./rng.ts";

/**
 * A time-stepped stand-in for the engine so the workspace can be designed against live
 * motion. It is NOT the authoritative DES engine (packages/engine): it exists only to
 * produce plausible frames with the same shape the server will stream.
 */

type Location =
  | { kind: "edge"; conn: Connection; elapsed: number; duration: number }
  | { kind: "queue"; block: ObjectId }
  | { kind: "service"; block: ObjectId }
  | { kind: "done"; block: ObjectId }
  | { kind: "held"; block: ObjectId };

interface Entity {
  id: number;
  born: number;
  rework: boolean;
  loc: Location;
}

interface Runtime {
  queue: number[];
  service: { ent: number; remaining: number }[];
  done: number[];
  held: number[];
  downUntil: number | null;
  nextFailureAt: number;
  lastActivity: number;
  entered: number;
  stateTime: Record<BlockState, number>;
}

const emptyStateTime = (): Record<BlockState, number> =>
  Object.fromEntries(BLOCK_STATES.map((s) => [s, 0])) as Record<BlockState, number>;

const SUBSTEP = 0.25;
const LOG_LIMIT = 400;

export const SPEED_FACTOR: Readonly<Record<Exclude<RunSpeed, "virtual">, number>> = {
  1: 1,
  2: 2,
  10: 10,
  100: 100,
  1000: 1000,
};
export const VIRTUAL_SECONDS_PER_FRAME = 90;

export class MockSim {
  /** The playback never fails: it is the editor's own sample, with no server to lose. */
  status: Exclude<RunStatus, "failed"> = "ready";
  speed: RunSpeed = 10;
  time = 0;
  events = 0;
  private readonly rng: () => number;
  private readonly doc: ModelDocument;
  private readonly horizon: number;
  private readonly entities = new Map<number, Entity>();
  private readonly rt = new Map<string, Runtime>();
  private readonly outgoing = new Map<string, Connection[]>();
  private readonly travel = new Map<string, number>();
  private readonly poolUse = new Map<string, number>();
  private nextEntity = 1;
  private nextArrival = 0;
  private completed = 0;
  private arrived = 0;
  private cycleTimeSum = 0;
  private logSeq = 0;
  readonly log: LogEntry[] = [];

  constructor(
    doc: ModelDocument,
    { seed, horizonSeconds }: { seed: number; horizonSeconds: number },
  ) {
    this.doc = doc;
    this.rng = mulberry32(seed);
    this.horizon = horizonSeconds;
    for (const c of doc.connections) {
      const list = this.outgoing.get(c.from) ?? [];
      list.push(c);
      this.outgoing.set(c.from, list);
      this.travel.set(c.id, travelSeconds(doc.layout, c));
    }
    for (const id of doc.order) {
      const b = doc.blocks[id];
      this.rt.set(id, {
        queue: [],
        service: [],
        done: [],
        held: [],
        downUntil: null,
        nextFailureAt:
          b?.kind === "processor" && b.downtime
            ? this.expDuration(b.downtime.mtbf)
            : Number.POSITIVE_INFINITY,
        lastActivity: Number.NEGATIVE_INFINITY,
        entered: 0,
        stateTime: emptyStateTime(),
      });
    }
  }

  /** Advances model time by `seconds`, in small fixed sub-steps. */
  advance(seconds: number) {
    let left = Math.min(seconds, this.horizon - this.time);
    while (left > 1e-9) {
      const dt = Math.min(SUBSTEP, left);
      this.substep(dt);
      left -= dt;
    }
    if (this.time >= this.horizon - 1e-9) {
      this.status = "completed";
      this.addLog("info", null, `Run completed at horizon (${formatClock(this.horizon)})`);
    }
  }

  /** Advances until at least one more event happens. */
  stepEvent() {
    const before = this.events;
    for (let i = 0; i < 40000 && this.events === before && this.time < this.horizon; i++) {
      this.substep(0.05);
    }
  }

  frame(): RunFrame {
    const blocks: Record<string, BlockLive> = {};
    let utilSum = 0;
    let utilN = 0;
    for (const id of this.doc.order) {
      const b = this.doc.blocks[id];
      const r = this.rt.get(id);
      if (!b || !r) continue;
      const state = this.stateOf(b, r);
      const capacity = capacityOf(b);
      const inUse =
        b.kind === "resourcePool" ? (this.poolUse.get(id) ?? 0) : r.service.length + r.done.length;
      blocks[id] = {
        state,
        contents: r.queue.length + r.service.length + r.done.length + r.held.length,
        queued: r.queue.length,
        inUse,
        capacity,
        stateTime: { ...r.stateTime },
        entered: r.entered,
      };
      if (b.kind === "processor" && this.time > 0) {
        utilSum += r.stateTime.busy / this.time;
        utilN += 1;
      }
    }
    const entities: EntityLive[] = [];
    for (const e of this.entities.values()) {
      if (e.loc.kind === "edge") {
        entities.push({
          id: e.id,
          rework: e.rework,
          placement: { at: "edge", connection: e.loc.conn.id, t: e.loc.elapsed / e.loc.duration },
        });
      } else {
        const r = this.rt.get(e.loc.block);
        const slot = r
          ? [...r.service.map((s) => s.ent), ...r.done, ...r.queue, ...r.held].indexOf(e.id)
          : 0;
        entities.push({
          id: e.id,
          rework: e.rework,
          placement: { at: "block", block: e.loc.block, slot: Math.max(0, slot) },
        });
      }
    }
    const hours = this.time / 3600;
    return {
      status: this.status,
      time: this.time,
      horizon: this.horizon,
      warmup: 0,
      speed: this.speed,
      events: this.events,
      blocks,
      entities,
      kpis: {
        throughputPerHour: hours > 0 ? this.completed / hours : 0,
        wip: this.entities.size,
        meanCycleTimeMin: this.completed > 0 ? this.cycleTimeSum / this.completed / 60 : null,
        utilization: utilN > 0 ? utilSum / utilN : 0,
        completed: this.completed,
        arrived: this.arrived,
      },
    };
  }

  /* ---------------- internals ---------------- */

  private substep(dt: number) {
    this.time += dt;
    const t = this.time;

    // Accumulate state time first, using the state that held over this sub-step.
    for (const id of this.doc.order) {
      const b = this.doc.blocks[id];
      const r = this.rt.get(id);
      if (b && r) r.stateTime[this.stateOf(b, r)] += dt;
    }

    // Edges: move entities along connections.
    for (const e of this.entities.values()) {
      if (e.loc.kind !== "edge") continue;
      e.loc.elapsed = Math.min(e.loc.duration, e.loc.elapsed + dt);
      if (e.loc.elapsed >= e.loc.duration) this.arrive(e, e.loc.conn.to);
    }

    // Blocks, downstream first so space frees up before upstream tries to push.
    for (let i = this.doc.order.length - 1; i >= 0; i--) {
      const id = this.doc.order[i];
      const b = id ? this.doc.blocks[id] : undefined;
      const r = id ? this.rt.get(id) : undefined;
      if (!b || !r || !id) continue;
      switch (b.kind) {
        case "processor":
          this.tickProcessor(b, r, dt, t);
          break;
        case "queue":
        case "delay":
        case "storage":
        case "batch":
        case "split":
        case "transportLink":
          this.pushOut(id, r.queue, "out");
          break;
        case "router":
          this.routeHeld(b, r);
          break;
        case "source":
          this.tickSource(b, r, t);
          break;
        default:
          break;
      }
    }
  }

  private tickSource(b: Extract<Block, { kind: "source" }>, r: Runtime, t: number) {
    while (t >= this.nextArrival) {
      const ent: Entity = {
        id: this.nextEntity++,
        born: this.nextArrival,
        rework: false,
        loc: { kind: "held", block: b.id },
      };
      this.entities.set(ent.id, ent);
      r.held.push(ent.id);
      r.entered += 1;
      this.arrived += 1;
      this.events += 1;
      const gap =
        b.arrivals.mode === "rate"
          ? -Math.log(1 - this.rng()) * (3600 / b.arrivals.perHour)
          : sampleSeconds(b.arrivals.time, this.rng);
      this.nextArrival += Math.max(0.5, gap);
      this.addLog("info", b.id, `Entity #${ent.id} created`);
    }
    this.pushOut(b.id, r.held, "out");
  }

  private tickProcessor(
    b: Extract<Block, { kind: "processor" }>,
    r: Runtime,
    dt: number,
    t: number,
  ) {
    if (r.downUntil !== null && t >= r.downUntil) {
      r.downUntil = null;
      r.nextFailureAt = b.downtime
        ? t + this.expDuration(b.downtime.mtbf)
        : Number.POSITIVE_INFINITY;
      this.events += 1;
      this.addLog("info", b.id, `${b.name} repaired`);
    }
    if (r.downUntil === null && t >= r.nextFailureAt && b.downtime) {
      r.downUntil = t + this.expDuration(b.downtime.mttr);
      this.events += 1;
      this.addLog("warn", b.id, `${b.name} failed — repair in ${formatDuration(r.downUntil - t)}`);
    }
    const down = r.downUntil !== null;

    if (!down) {
      for (const s of r.service) s.remaining -= dt;
      for (let i = r.service.length - 1; i >= 0; i--) {
        const s = r.service[i];
        if (!s || s.remaining > 0) continue;
        r.service.splice(i, 1);
        r.done.push(s.ent);
        this.release(b);
        const e = this.entities.get(s.ent);
        if (e) e.loc = { kind: "done", block: b.id };
        this.events += 1;
      }
    }

    this.pushOut(b.id, r.done, "out");

    while (
      !down &&
      r.queue.length > 0 &&
      r.service.length + r.done.length < b.servers &&
      this.canSeize(b)
    ) {
      const ent = r.queue.shift();
      if (ent === undefined) break;
      this.seize(b);
      r.service.push({ ent, remaining: sampleSeconds(b.duration, this.rng) });
      const e = this.entities.get(ent);
      if (e) e.loc = { kind: "service", block: b.id };
      r.lastActivity = t;
      this.events += 1;
    }
  }

  private routeHeld(b: Extract<Block, { kind: "router" }>, r: Runtime) {
    while (r.held.length > 0) {
      const ent = r.held[0];
      const e = ent === undefined ? undefined : this.entities.get(ent);
      if (!e) {
        r.held.shift();
        continue;
      }
      const port: PortId = this.rng() < b.probabilityTrue ? "outT" : "outF";
      const conn = this.outgoing.get(b.id)?.find((c) => c.fromPort === port);
      if (!conn || !this.canAccept(conn.to)) break;
      r.held.shift();
      e.rework = port === "outF";
      if (e.rework) this.addLog("warn", b.id, `Entity #${e.id} failed inspection — sent to rework`);
      this.depart(e, conn);
    }
  }

  private pushOut(blockId: ObjectId, list: number[], port: PortId) {
    const conn = this.outgoing.get(blockId)?.find((c) => c.fromPort === port);
    if (!conn) return;
    while (list.length > 0 && this.canAccept(conn.to)) {
      const ent = list.shift();
      const e = ent === undefined ? undefined : this.entities.get(ent);
      if (e) this.depart(e, conn);
    }
  }

  private depart(e: Entity, conn: Connection) {
    e.loc = { kind: "edge", conn, elapsed: 0, duration: this.travel.get(conn.id) ?? 4 };
    const r = this.rt.get(conn.from);
    if (r) r.lastActivity = this.time;
    this.events += 1;
  }

  private arrive(e: Entity, to: ObjectId) {
    const b = this.doc.blocks[to];
    const r = this.rt.get(to);
    if (!b || !r) return;
    r.entered += 1;
    r.lastActivity = this.time;
    this.events += 1;
    if (b.kind === "sink") {
      this.entities.delete(e.id);
      this.completed += 1;
      const ct = this.time - e.born;
      this.cycleTimeSum += ct;
      this.addLog("info", b.id, `Entity #${e.id} completed — cycle time ${formatDuration(ct)}`);
      return;
    }
    if (b.kind === "router" || b.kind === "source") {
      e.loc = { kind: "held", block: to };
      r.held.push(e.id);
      return;
    }
    e.loc = { kind: "queue", block: to };
    r.queue.push(e.id);
  }

  private incoming(blockId: ObjectId): number {
    let n = 0;
    for (const e of this.entities.values())
      if (e.loc.kind === "edge" && e.loc.conn.to === blockId) n++;
    return n;
  }

  private canAccept(blockId: ObjectId): boolean {
    const b = this.doc.blocks[blockId];
    const r = this.rt.get(blockId);
    if (!b || !r) return false;
    const load =
      r.queue.length + r.service.length + r.done.length + r.held.length + this.incoming(blockId);
    switch (b.kind) {
      case "sink":
        return true;
      case "router":
        return r.held.length + this.incoming(blockId) < 1;
      case "processor": {
        const q =
          b.queueCapacity.kind === "unbounded" ? Number.POSITIVE_INFINITY : b.queueCapacity.value;
        return load < b.servers + q;
      }
      case "queue":
      case "storage":
      case "delay":
      case "transportLink":
        return "capacity" in b && b.capacity.kind === "finite" ? load < b.capacity.value : true;
      default:
        return true;
    }
  }

  private canSeize(b: Extract<Block, { kind: "processor" }>): boolean {
    return b.resources.every((need) => {
      const pool = this.doc.blocks[need.pool];
      if (pool?.kind !== "resourcePool") return true;
      return (this.poolUse.get(need.pool) ?? 0) + need.quantity <= pool.capacity;
    });
  }

  private seize(b: Extract<Block, { kind: "processor" }>) {
    for (const need of b.resources)
      this.poolUse.set(need.pool, (this.poolUse.get(need.pool) ?? 0) + need.quantity);
  }

  private release(b: Extract<Block, { kind: "processor" }>) {
    for (const need of b.resources)
      this.poolUse.set(need.pool, Math.max(0, (this.poolUse.get(need.pool) ?? 0) - need.quantity));
  }

  private stateOf(b: Block, r: Runtime): BlockState {
    if (this.status === "ready") return "idle";
    const recent = this.time - r.lastActivity < 6;
    switch (b.kind) {
      case "processor":
        if (r.downUntil !== null) return "down";
        if (r.service.length > 0) return "busy";
        if (r.done.length > 0) return "blocked";
        if (r.queue.length > 0) return "blocked";
        return "starved";
      case "source":
        return r.held.length > 0 ? "blocked" : "busy";
      case "queue":
      case "storage": {
        const full =
          "capacity" in b && b.capacity.kind === "finite" && r.queue.length >= b.capacity.value;
        if (full) return "blocked";
        return r.queue.length > 0 ? "busy" : "idle";
      }
      case "resourcePool": {
        const used = this.poolUse.get(b.id) ?? 0;
        return used >= b.capacity ? "blocked" : used > 0 ? "busy" : "idle";
      }
      default:
        return recent ? "busy" : "idle";
    }
  }

  private expDuration(d: { value: number; unit: "ms" | "s" | "min" | "h" }): number {
    return sampleSeconds({ kind: "exponential", mean: d.value, unit: d.unit }, this.rng);
  }

  private addLog(level: LogLevel, object: ObjectId | null, message: string) {
    this.log.push({ seq: this.logSeq++, time: this.time, level, object, message });
    if (this.log.length > LOG_LIMIT) this.log.splice(0, this.log.length - LOG_LIMIT);
  }
}

function capacityOf(b: Block): number | null {
  switch (b.kind) {
    case "processor":
      return b.servers;
    case "resourcePool":
      return b.capacity;
    case "queue":
    case "storage":
    case "delay":
    case "transportLink":
      return b.capacity.kind === "finite" ? b.capacity.value : null;
    default:
      return null;
  }
}

export function formatClock(seconds: number): string {
  const tenths = Math.floor(Math.max(0, seconds) * 10);
  const h = Math.floor(tenths / 36000);
  const m = Math.floor((tenths % 36000) / 600);
  const s = (tenths % 600) / 10;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${s.toFixed(1).padStart(4, "0")}`;
}

export function formatDuration(seconds: number): string {
  if (seconds < 90) return `${seconds.toFixed(1)} s`;
  if (seconds < 5400) return `${(seconds / 60).toFixed(1)} min`;
  return `${(seconds / 3600).toFixed(2)} h`;
}
