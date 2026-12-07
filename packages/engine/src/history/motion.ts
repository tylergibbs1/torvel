import {
  type MotionDevices,
  type MotionLog,
  type MotionRail,
  type MotionWalks,
  type ObjectId,
  TorvelError,
} from "@torvel/contracts";
import { NO_UNIT, type WalkPart } from "../context.ts";

export interface MotionOptions {
  /** Most stays kept; later ones are counted as dropped. About 40 bytes per stay. */
  readonly capacity: number;
}

const MIN_MOTION_CAPACITY = 16;
const MAX_MOTION_CAPACITY = 1 << 24;
/** About 10 MB: an 8-hour line with a few thousand parts fits many times over. */
export const DEFAULT_MOTION: MotionOptions = { capacity: 1 << 18 };

export interface MotionRequest {
  readonly fromMs: number;
  /** Default and maximum: now. */
  readonly toMs?: number | undefined;
}

export function checkMotionOptions(o: MotionOptions): void {
  const c = o.capacity;
  if (!Number.isInteger(c) || c < MIN_MOTION_CAPACITY || c > MAX_MOTION_CAPACITY)
    throw new TorvelError(
      "invalid_input",
      `motion capacity must be an integer in [${MIN_MOTION_CAPACITY}, ${MAX_MOTION_CAPACITY}]`,
    );
}

const OPEN = -1;
const INITIAL = 1024;

/**
 * Records every entity's stays in objects (see `MotionLog`), columnar and
 * append-only. A stay opens when an object takes the entity, gets its done time
 * when the object's timed activity finishes, and closes when the next object
 * takes it or it leaves the system. Stays begin in time order, so `inMs` is
 * ascending. Only reads the simulation.
 */
export class MotionRecorder {
  private readonly objects: readonly ObjectId[];
  private readonly index: ReadonlyMap<string, number>;
  private readonly capacity: number;
  private length = 0;
  private dropped = 0;
  private entity = new Float64Array(INITIAL);
  private object = new Uint32Array(INITIAL);
  private inMs = new Float64Array(INITIAL);
  private doneMs = new Float64Array(INITIAL);
  private outMs = new Float64Array(INITIAL);
  /** The slot of each stay (-1 none); kept once an object reports one. */
  private spot: Int32Array | null = null;
  /** Device moves, in start order (cranes, lift cabins). */
  private readonly devices: {
    object: number[];
    unit: number[];
    startMs: number[];
    endMs: number[];
    from: (readonly [number, number, number])[];
    to: (readonly [number, number, number])[];
  } = { object: [], unit: [], startMs: [], endMs: [], from: [], to: [] };
  /** Entity id → its open stay. */
  private readonly open = new Map<number, number>();
  /** Stay → the fleet vehicle it rides on (few: only loads on vehicles). */
  private readonly rides = new Map<number, number>();
  /** Walks of resource units, in start order (few: one per unit per job). */
  private readonly places: string[] = [];
  private readonly placeIndex = new Map<string, number>();
  private readonly walks: {
    pool: number[];
    from: number[];
    to: number[];
    startMs: number[];
    endMs: number[];
    fromShare: number[];
    toShare: number[];
    unit: number[];
  } = {
    pool: [],
    from: [],
    to: [],
    startMs: [],
    endMs: [],
    fromShare: [],
    toShare: [],
    unit: [],
  };

  /** Train poses and block states, in time order (few: one per run, stop or block change). */
  private readonly railLog: { poses: MotionRail["poses"]; blocks: MotionRail["blocks"] } = {
    poses: [],
    blocks: [],
  };

  constructor(objects: readonly ObjectId[], options: MotionOptions) {
    checkMotionOptions(options);
    this.objects = objects;
    this.index = new Map(objects.map((id, i) => [id, i]));
    this.capacity = options.capacity;
  }

  /** `entity` is now inside `objectId` (it left wherever it was), on fleet vehicle `unit` if any. */
  entered(objectId: ObjectId, entity: number, now: number, unit: number): void {
    this.close(entity, now);
    if (this.length === this.capacity) {
      this.dropped++;
      return;
    }
    if (this.length === this.entity.length) this.grow();
    const s = this.length++;
    this.entity[s] = entity;
    this.object[s] = this.index.get(objectId) ?? 0;
    this.inMs[s] = now;
    this.doneMs[s] = OPEN;
    this.outMs[s] = OPEN;
    if (this.spot !== null) this.spot[s] = -1;
    this.open.set(entity, s);
    if (unit !== NO_UNIT) this.rides.set(s, unit);
  }

  /** `entity`'s open stay is in slot `spot` of its object. */
  placed(entity: number, spot: number): void {
    const s = this.open.get(entity);
    if (s === undefined) return;
    this.spot ??= new Int32Array(this.entity.length).fill(-1);
    this.spot[s] = spot;
  }

  /** Unit `unit` of `objectId` moves from `from` to `to` over `[start, end]`. */
  moved(
    objectId: ObjectId,
    unit: number,
    from: readonly [number, number, number],
    to: readonly [number, number, number],
    start: number,
    end: number,
  ): void {
    const d = this.devices;
    if (d.startMs.length + this.walks.startMs.length + this.length >= this.capacity) {
      this.dropped++;
      return;
    }
    d.object.push(this.index.get(objectId) ?? 0);
    d.unit.push(unit);
    d.startMs.push(start);
    d.endMs.push(end);
    d.from.push(from);
    d.to.push(to);
  }

  /** Device moves overlapping `[from, to]`. */
  private devicesIn(from: number, to: number): MotionDevices {
    const d = this.devices;
    const out: MotionDevices = {
      id: [],
      object: [],
      unit: [],
      startMs: [],
      endMs: [],
      fromX: [],
      fromY: [],
      fromZ: [],
      toX: [],
      toY: [],
      toZ: [],
    };
    for (let i = 0; i < d.startMs.length; i++) {
      const start = d.startMs[i] as number;
      const end = d.endMs[i] as number;
      if (start > to) break;
      if (end < from) continue;
      const a = d.from[i] as readonly [number, number, number];
      const b = d.to[i] as readonly [number, number, number];
      out.id.push(i);
      out.object.push(d.object[i] as number);
      out.unit.push(d.unit[i] as number);
      out.startMs.push(start);
      out.endMs.push(end);
      out.fromX.push(a[0]);
      out.fromY.push(a[1]);
      out.fromZ.push(a[2]);
      out.toX.push(b[0]);
      out.toY.push(b[1]);
      out.toZ.push(b[2]);
    }
    return out;
  }

  /** The timed activity of `entity` where it is now has finished. */
  done(entity: number, now: number): void {
    const s = this.open.get(entity);
    if (s !== undefined) this.doneMs[s] = now;
  }

  /**
   * A unit of `pool` (fleet vehicle `unit`, 0 for a pool's unit) walks `part` of the way from
   * `from` to `to` over `[start, end]`; its id.
   */
  walked(
    pool: string,
    from: string,
    to: string,
    how: { start: number; end: number; part: WalkPart; unit: number },
  ): number | null {
    const w = this.walks;
    if (w.startMs.length + this.length >= this.capacity) {
      this.dropped++;
      return null;
    }
    w.pool.push(this.place(pool));
    w.from.push(this.place(from));
    w.to.push(this.place(to));
    w.startMs.push(how.start);
    w.endMs.push(how.end);
    w.fromShare.push(how.part.fromShare);
    w.toShare.push(how.part.toShare);
    w.unit.push(how.unit);
    return w.startMs.length - 1;
  }

  /** Walk `id` stops at `end`, `toShare` of the way along (a vehicle sent elsewhere). */
  cut(id: number, end: number, toShare: number): void {
    const w = this.walks;
    if (id >= w.endMs.length) return;
    w.endMs[id] = end;
    w.toShare[id] = toShare;
  }

  /** A train pose or block state, kept whole: a reader needs every one up to its window. */
  rail<K extends keyof MotionRail>(kind: K, item: MotionRail[K][number]): void {
    (this.railLog[kind] as MotionRail[K][number][]).push(item);
  }

  /**
   * Rail items a window needs: the latest of each train and each block at or before `from`
   * (where it stands as the window starts), then every one after `from` up to `to`.
   */
  private railIn(from: number, to: number): MotionRail {
    return {
      poses: window(this.railLog.poses, (p) => p.key, from, to),
      blocks: window(this.railLog.blocks, (b) => `${b.yard}/${b.track}`, from, to),
    };
  }

  private place(id: string): number {
    const known = this.placeIndex.get(id);
    if (known !== undefined) return known;
    this.places.push(id);
    this.placeIndex.set(id, this.places.length - 1);
    return this.places.length - 1;
  }

  /**
   * Walks overlapping `[from, to]`, and each fleet vehicle's last walk before them, which says
   * where it stands.
   */
  private walksIn(from: number, to: number): MotionWalks {
    const w = this.walks;
    const ids: number[] = [];
    const standing = new Map<string, number>();
    for (let i = 0; i < w.startMs.length; i++) {
      if ((w.startMs[i] as number) > to) break;
      if ((w.endMs[i] as number) >= from) ids.push(i);
      else if ((w.unit[i] as number) > 0) standing.set(`${w.pool[i]} ${w.unit[i]}`, i);
    }
    if (standing.size > 0) ids.push(...standing.values());
    ids.sort((a, b) => a - b);
    const column = (c: readonly number[]) => ids.map((i) => c[i] as number);
    const out: MotionWalks = {
      places: [...this.places] as ObjectId[],
      id: ids,
      pool: column(w.pool),
      from: column(w.from),
      to: column(w.to),
      startMs: column(w.startMs),
      endMs: column(w.endMs),
    };
    // Whole walks of pools need neither column; each appears only when some walk needs it.
    const partial = ids.some((i) => w.fromShare[i] !== 0 || w.toShare[i] !== 1);
    const vehicles = ids.some((i) => (w.unit[i] as number) > 0);
    return {
      ...out,
      ...(partial ? { fromShare: column(w.fromShare), toShare: column(w.toShare) } : {}),
      ...(vehicles ? { unit: column(w.unit) } : {}),
    };
  }

  /** `entity` left the system (sink, scrap, drop, consumed by a batch or split). */
  close(entity: number, now: number): void {
    const s = this.open.get(entity);
    if (s === undefined) return;
    this.outMs[s] = now;
    this.open.delete(entity);
  }

  /** Stays overlapping `[fromMs, toMs]` as of `now`; zero-length stays are left out. */
  read(request: MotionRequest, now: number): MotionLog {
    const from = request.fromMs;
    const to = Math.min(request.toMs ?? now, now);
    if (request.toMs !== undefined && request.toMs < from) {
      throw new TorvelError("invalid_input", `toMs ${request.toMs} is before fromMs ${from}`);
    }
    const log: MotionLog = {
      fromMs: from,
      toMs: to,
      nowMs: now,
      complete: this.dropped === 0,
      objects: [...this.objects],
      id: [],
      entity: [],
      object: [],
      inMs: [],
      doneMs: [],
      outMs: [],
      ...(this.places.length === 0 ? {} : { walks: this.walksIn(from, to) }),
      ...(this.spot === null ? {} : { spot: [] }),
      ...(this.devices.startMs.length === 0 ? {} : { devices: this.devicesIn(from, to) }),
      ...(this.railLog.poses.length === 0 ? {} : { rail: this.railIn(from, to) }),
    };
    const end = this.firstStartingAtOrAfter(to + 1);
    for (let s = 0; s < end; s++) {
      const a = this.inMs[s] as number;
      const b = this.outMs[s] as number;
      if (b === a || (b !== OPEN && b <= from)) continue;
      log.id.push(s);
      log.entity.push(this.entity[s] as number);
      log.object.push(this.object[s] as number);
      log.inMs.push(a);
      log.doneMs.push(this.doneMs[s] as number);
      log.outMs.push(b);
      log.spot?.push(this.spot?.[s] ?? -1);
    }
    if (log.id.some((s) => this.rides.has(s)))
      log.unit = log.id.map((s) => this.rides.get(s) ?? NO_UNIT);
    return log;
  }

  private firstStartingAtOrAfter(t: number): number {
    let lo = 0;
    let hi = this.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((this.inMs[mid] as number) < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private grow(): void {
    const size = Math.min(this.capacity, this.entity.length * 2);
    const f64 = (old: Float64Array) => {
      const next = new Float64Array(size);
      next.set(old);
      return next;
    };
    this.entity = f64(this.entity);
    this.inMs = f64(this.inMs);
    this.doneMs = f64(this.doneMs);
    this.outMs = f64(this.outMs);
    const obj = new Uint32Array(size);
    obj.set(this.object);
    this.object = obj;
    if (this.spot !== null) {
      const spot = new Int32Array(size).fill(-1);
      spot.set(this.spot);
      this.spot = spot;
    }
  }
}

/** Items of a time-ordered log in `(from, to]`, after the latest of each key at or before `from`. */
function window<T extends { readonly atMs: number }>(
  log: readonly T[],
  keyOf: (item: T) => string,
  from: number,
  to: number,
): T[] {
  const before = new Map<string, T>();
  const after: T[] = [];
  for (const item of log) {
    if (item.atMs > to) break;
    if (item.atMs <= from) before.set(keyOf(item), item);
    else after.push(item);
  }
  return [...before.values(), ...after];
}
