import {
  HISTORY_STATES,
  type ObjectId,
  type ObjectKind,
  type ObjectLane,
  type ObjectState,
  type RunHistory,
  type SystemLane,
  TorvelError,
} from "@torvel/contracts";
import type { Observed } from "../context.ts";
import type { EngineNode } from "../engine-model.ts";
import type { SystemStats } from "../system-stats.ts";
import { Track } from "./track.ts";

export interface HistoryOptions {
  /**
   * Most segments kept per object (and for the system lane); an even integer
   * in [MIN_HISTORY_CAPACITY, MAX_HISTORY_CAPACITY]. Memory is about
   * `capacity × 90 bytes` per object; once a lane fills it is coarsened to
   * segments of ⌈4·horizon / capacity⌉ ms (totals stay exact).
   */
  readonly capacity: number;
}

export const MIN_HISTORY_CAPACITY = 8;
export const MAX_HISTORY_CAPACITY = 1 << 20;
export const DEFAULT_HISTORY: HistoryOptions = { capacity: 4096 };

export interface HistoryRequest {
  readonly fromMs: number;
  /** Default and maximum: now. */
  readonly toMs?: number | undefined;
  readonly maxSegments?: number | undefined;
}

const STATE_CODE: Readonly<Record<ObjectState, number>> = Object.fromEntries(
  HISTORY_STATES.map((s, i) => [s, i]),
) as Record<ObjectState, number>;
const STATE_COUNT = HISTORY_STATES.length;

/** System counters, in track counter order. */
const ARRIVED = 0;
const COMPLETED = 1;
const CYCLE_MS = 2;
const SYSTEM_COUNTERS = 3;

export function checkHistoryOptions(o: HistoryOptions): void {
  const c = o.capacity;
  if (!Number.isInteger(c) || c % 2 !== 0 || c < MIN_HISTORY_CAPACITY || c > MAX_HISTORY_CAPACITY)
    throw new TorvelError(
      "invalid_input",
      `history capacity must be an even integer in [${MIN_HISTORY_CAPACITY}, ${MAX_HISTORY_CAPACITY}]`,
    );
}

/**
 * Records every object's state and occupancy, and the system's WIP, arrivals
 * and completions, as bounded columnar tracks. `observe` is called once per
 * instant, just before the clock leaves it, so changes and reversals within
 * one instant (zero-length states) never show. Only reads the simulation.
 *
 * To stay cheap it looks only at objects that may have changed this instant:
 * owners of the events that ran, objects reported by `SimContext.changed`,
 * and the queues feeding those (a queue's state depends on whether its
 * downstream blocks).
 */
export class HistoryRecorder {
  private readonly objects: readonly Observed[];
  private readonly kinds: readonly ObjectKind[];
  /** Objects whose `next` is object i: `upstream[upstreamStart[i] .. upstreamStart[i+1])`. */
  private readonly upstream: Int32Array;
  private readonly upstreamStart: Int32Array;
  private readonly flagged: Uint8Array;
  private readonly pending: Int32Array;
  private pendingCount = 0;
  /** What each object's track last recorded. */
  private readonly lastState: (ObjectState | null)[];
  private readonly lastLevel: Float64Array;
  private readonly tracks: Track[];
  private readonly system: SystemStats;
  private readonly systemTrack: Track;
  private readonly horizon: number;
  private readonly warmup: number;
  /** System counter values already recorded (they restart at the warm-up reset). */
  private seenArrivals = 0;
  private seenCompletions = 0;
  private seenCycleMs = 0;
  private readonly increments = new Float64Array(SYSTEM_COUNTERS);

  constructor(
    specs: readonly EngineNode[],
    nodes: readonly Observed[],
    pools: readonly Observed[],
    system: SystemStats,
    horizon: number,
    warmup: number,
    options: HistoryOptions,
  ) {
    const objects = [...nodes, ...pools];
    this.objects = objects;
    this.kinds = [...specs.map((s) => s.kind), ...pools.map((): ObjectKind => "resourcePool")];
    // Sinks and routers never hold entities or change state: one row at the
    // start covers them, so changes there are not even flagged.
    objects.forEach((o, i) => {
      const kind = specs[i]?.kind;
      if (kind !== "sink" && kind !== "router" && kind !== "release") o.historySlot = i;
    });
    // Only a queue's state reads its downstream (blocked when the next object
    // blocks), so a change is also checked at the queues feeding it.
    const feeders: number[][] = objects.map(() => []);
    specs.forEach((spec, i) => {
      if (spec.kind === "queue") feeders[spec.next]?.push(i);
    });
    this.upstreamStart = new Int32Array(objects.length + 1);
    feeders.forEach((f, i) => {
      this.upstreamStart[i + 1] = (this.upstreamStart[i] as number) + f.length;
    });
    this.upstream = Int32Array.from(feeders.flat());
    this.flagged = new Uint8Array(objects.length);
    this.lastState = objects.map(() => null);
    this.lastLevel = new Float64Array(objects.length);
    this.pending = new Int32Array(objects.length);
    for (let i = 0; i < objects.length; i++) this.flag(i);
    this.system = system;
    this.horizon = horizon;
    this.warmup = warmup;
    this.tracks = objects.map(() => new Track(options.capacity, STATE_COUNT, 0, horizon));
    this.systemTrack = new Track(options.capacity, 0, SYSTEM_COUNTERS, horizon);
  }

  /** Bytes the tracks hold now; never more than `maxBytes`. */
  get bytes(): number {
    return this.tracks.reduce((sum, t) => sum + t.bytes, this.systemTrack.bytes);
  }

  /** The memory bound: what the tracks hold once every lane is full. */
  get maxBytes(): number {
    const c = this.systemTrack.capacity;
    return (
      this.tracks.length * Track.maxBytes(c, STATE_COUNT, 0) + Track.maxBytes(c, 0, SYSTEM_COUNTERS)
    );
  }

  /** The object in `slot` may have changed at the current instant. */
  flag(slot: number): void {
    if (this.flagged[slot] === 1) return;
    this.flagged[slot] = 1;
    this.pending[this.pendingCount++] = slot;
  }

  /** Records whatever changed at instant `now` (all events at `now` have run). */
  observe(now: number): void {
    const count = this.pendingCount;
    const pending = this.pending;
    const flagged = this.flagged;
    for (let p = 0; p < count; p++) {
      const slot = pending[p] as number;
      this.check(slot, now);
      const stop = this.upstreamStart[slot + 1] as number;
      for (let u = this.upstreamStart[slot] as number; u < stop; u++) {
        const up = this.upstream[u] as number;
        if (flagged[up] !== 1) this.check(up, now);
      }
    }
    for (let p = 0; p < count; p++) flagged[pending[p] as number] = 0;
    this.pendingCount = 0;
    this.observeSystem(now);
  }

  private check(slot: number, now: number): void {
    const o = this.objects[slot] as Observed;
    const state = o.state();
    const level = o.occupancyNow;
    if (state === this.lastState[slot] && level === this.lastLevel[slot]) return;
    this.lastState[slot] = state;
    this.lastLevel[slot] = level;
    (this.tracks[slot] as Track).append(now, STATE_CODE[state], level, null);
  }

  /** The system counters were zeroed (warm-up): later increments count from zero. */
  countersReset(): void {
    this.seenArrivals = 0;
    this.seenCompletions = 0;
    this.seenCycleMs = 0;
  }

  private observeSystem(now: number): void {
    const s = this.system;
    const track = this.systemTrack;
    const wip = s.wip.current;
    if (
      s.arrivals === this.seenArrivals &&
      s.completions === this.seenCompletions &&
      wip === track.lastLevel
    )
      return;
    let cycleMs = 0;
    for (const c of s.cycleTime) cycleMs += c.total;
    const inc = this.increments;
    inc[ARRIVED] = s.arrivals - this.seenArrivals;
    inc[COMPLETED] = s.completions - this.seenCompletions;
    inc[CYCLE_MS] = cycleMs - this.seenCycleMs;
    track.append(now, 0, wip, inc);
    this.seenArrivals = s.arrivals;
    this.seenCompletions = s.completions;
    this.seenCycleMs = cycleMs;
  }

  read(request: HistoryRequest, now: number): RunHistory {
    const from = request.fromMs;
    const to = Math.min(request.toMs ?? now, now);
    if (request.toMs !== undefined && request.toMs < from) {
      throw new TorvelError("invalid_input", `toMs ${request.toMs} is before fromMs ${from}`);
    }
    const lo = Math.min(from, to);
    const max = request.maxSegments ?? null;
    let start = lo;
    let resolution = this.systemTrack.minSpan;
    const objects: Record<ObjectId, ObjectLane> = {};
    this.objects.forEach((o, i) => {
      const w = (this.tracks[i] as Track).window(lo, to, now, max);
      objects[o.id] = objectLane(this.kinds[i] as ObjectKind, w.rows, w.end);
      start = Math.min(start, w.rows.length > 0 ? (w.rows.t[0] ?? lo) : lo);
      resolution = Math.max(resolution, w.rows.minSpan);
    });
    const sys = this.systemTrack.window(lo, to, now, max);
    start = Math.min(start, sys.rows.length > 0 ? (sys.rows.t[0] ?? lo) : lo);
    return {
      fromMs: start,
      toMs: to,
      nowMs: now,
      horizonMs: this.horizon,
      warmupMs: this.warmup,
      resolutionMs: Math.max(resolution, sys.rows.minSpan),
      states: [...HISTORY_STATES],
      objects,
      system: systemLane(sys.rows, sys.end),
    };
  }
}

function objectLane(kind: ObjectKind, rows: Track, end: number): ObjectLane {
  const n = rows.length;
  const lane: ObjectLane = { kind, t: [], state: [], occupancy: [], merged: [] };
  for (let r = 0; r < n; r++) {
    lane.t.push(rows.t[r] as number);
    lane.occupancy.push(rows.level[r] as number);
    if (!rows.isMerged(r)) {
      lane.state.push(rows.code[r] as number);
      continue;
    }
    const stateMs = HISTORY_STATES.map((_, k) => rows.stateMs(r, k, end));
    let longest = 0;
    for (let k = 1; k < stateMs.length; k++) {
      if ((stateMs[k] as number) > (stateMs[longest] as number)) longest = k;
    }
    const len = rows.rowEnd(r, end) - (rows.t[r] as number);
    lane.state.push(longest);
    lane.merged.push({
      i: r,
      stateMs,
      occupancyMean: len > 0 ? rows.levelArea(r, end) / len : (rows.level[r] as number),
      occupancyMax: rows.levelMax(r),
    });
  }
  return lane;
}

function systemLane(rows: Track, end: number): SystemLane {
  const n = rows.length;
  const lane: SystemLane = {
    t: [],
    wip: [],
    arrived: [],
    completed: [],
    cycleTimeMs: [],
    merged: [],
  };
  for (let r = 0; r < n; r++) {
    const start = rows.t[r] as number;
    lane.t.push(start);
    lane.wip.push(rows.level[r] as number);
    lane.arrived.push(rows.counter(r, ARRIVED));
    lane.completed.push(rows.counter(r, COMPLETED));
    lane.cycleTimeMs.push(rows.counter(r, CYCLE_MS));
    if (rows.isMerged(r)) {
      const len = rows.rowEnd(r, end) - start;
      lane.merged.push({
        i: r,
        wipMean: len > 0 ? rows.levelArea(r, end) / len : (rows.level[r] as number),
        wipMax: rows.levelMax(r),
      });
    }
  }
  return lane;
}
