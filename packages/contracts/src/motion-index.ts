import type { MotionDevices, MotionLog, MotionWalks } from "./motion.ts";
import { RailStore } from "./motion-rail.ts";

/**
 * Every stay a reader has merged from motion windows, dense by stay id. A stay
 * read again (it was open, now it is closed) replaces the earlier copy.
 */
export class MotionStore {
  objects: readonly string[] = [];
  nowMs = 0;
  complete = true;
  count = 0;
  entity = new Float64Array(256);
  object = new Int32Array(256);
  inMs = new Float64Array(256);
  doneMs = new Float64Array(256);
  outMs = new Float64Array(256);
  /** The slot each stay took inside its object (a rack's address order), -1 none. */
  spot = new Int32Array(256).fill(-1);
  /** The fleet vehicle a stay rides on (walks' `unit`), -1 for none. */
  unit = new Int32Array(256);
  /** Bumped by every merge that changed something; readers rebuild their index on change. */
  version = 0;
  /** Walks of resource units merged so far, by walk id (see `MotionWalks`). */
  readonly walks = new WalkStore();
  /** Device moves merged so far (crane bridges, lift cabins). */
  readonly devices = new DeviceStore();
  /** Train poses and block states merged so far (see `MotionRail`). */
  readonly rail = new RailStore();

  merge(log: MotionLog): void {
    if (this.objects.length === 0) this.objects = log.objects;
    this.complete = this.complete && log.complete;
    this.nowMs = Math.max(this.nowMs, log.nowMs);
    if (log.walks) this.walks.merge(log.walks);
    if (log.devices) this.devices.merge(log.devices, log.objects);
    if (log.rail) this.rail.merge(log.rail);
    for (let i = 0; i < log.id.length; i++) {
      const s = log.id[i] as number;
      if (s >= this.entity.length) this.grow(s + 1);
      this.entity[s] = log.entity[i] as number;
      this.object[s] = log.object[i] as number;
      this.inMs[s] = log.inMs[i] as number;
      this.doneMs[s] = log.doneMs[i] as number;
      this.outMs[s] = log.outMs[i] as number;
      this.spot[s] = log.spot?.[i] ?? -1;
      this.unit[s] = log.unit?.[i] ?? -1;
      // Stays that were zero-length or ended before every window ever read are never sent:
      // mark the gap so they are never active.
      for (let g = this.count; g < s; g++) this.object[g] = -1;
      this.count = Math.max(this.count, s + 1);
    }
    this.version++;
  }

  private grow(min: number): void {
    let size = this.entity.length;
    while (size < min) size *= 2;
    const f = (a: Float64Array) => {
      const n = new Float64Array(size);
      n.set(a);
      return n;
    };
    this.entity = f(this.entity);
    this.inMs = f(this.inMs);
    this.doneMs = f(this.doneMs);
    this.outMs = f(this.outMs);
    const i32 = (a: Int32Array) => {
      const n = new Int32Array(size);
      n.set(a);
      return n;
    };
    this.object = i32(this.object);
    this.unit = i32(this.unit);
    const spot = new Int32Array(size).fill(-1);
    spot.set(this.spot);
    this.spot = spot;
  }
}

/** One unit on its way at some time: between which places, and how far along that way (0..1). */
export interface WalkAt {
  readonly pool: string;
  readonly from: string;
  readonly to: string;
  readonly progress: number;
}

/**
 * Where one fleet vehicle is at some time: on the way between two places, `progress` along it;
 * `moving` unless it stands where its last drive ended; `waiting` when it stands part-way along
 * a way (stopped at a zone another vehicle holds).
 */
export interface VehicleAt extends WalkAt {
  readonly moving: boolean;
  readonly waiting: boolean;
}

/** Walks of resource units, dense by walk id; walks start in time order. */
class WalkStore {
  places: readonly string[] = [];
  readonly pool: number[] = [];
  readonly from: number[] = [];
  readonly to: number[] = [];
  readonly startMs: number[] = [];
  readonly endMs: number[] = [];
  readonly fromShare: number[] = [];
  readonly toShare: number[] = [];
  readonly unit: number[] = [];
  /** Walk ids of each fleet vehicle ("pool unit"), ascending. */
  private readonly byUnit = new Map<string, number[]>();
  /** Longest walk merged: how far back a walk still under way at `t` can have started. */
  private longest = 0;

  merge(w: MotionWalks): void {
    if (w.places.length > this.places.length) this.places = w.places;
    for (let i = 0; i < w.id.length; i++) {
      const id = w.id[i] as number;
      // Ids a window left out (they ended before it) stay empty: never under way.
      while (this.startMs.length < id) {
        for (const c of [this.pool, this.from, this.to]) c.push(-1);
        this.startMs.push(0);
        this.endMs.push(0);
        this.fromShare.push(0);
        this.toShare.push(1);
        this.unit.push(0);
      }
      this.pool[id] = w.pool[i] as number;
      this.from[id] = w.from[i] as number;
      this.to[id] = w.to[i] as number;
      this.startMs[id] = w.startMs[i] as number;
      this.endMs[id] = w.endMs[i] as number;
      this.fromShare[id] = w.fromShare?.[i] ?? 0;
      this.toShare[id] = w.toShare?.[i] ?? 1;
      this.unit[id] = w.unit?.[i] ?? 0;
      this.longest = Math.max(this.longest, (w.endMs[i] as number) - (w.startMs[i] as number));
      if (this.unit[id] > 0) this.index(`${w.places[w.pool[i] as number]} ${this.unit[id]}`, id);
    }
  }

  private index(key: string, id: number): void {
    let ids = this.byUnit.get(key);
    if (ids === undefined) {
      ids = [];
      this.byUnit.set(key, ids);
    }
    const last = ids[ids.length - 1];
    if (last === undefined || last < id) ids.push(id);
    else if (!ids.includes(id)) {
      ids.push(id);
      ids.sort((a, b) => a - b);
    }
  }

  /** Where vehicle `unit` of fleet `pool` is at `t`, or null before its first drive. */
  vehicle(pool: string, unit: number, t: number): VehicleAt | null {
    const ids = this.byUnit.get(`${pool} ${unit}`);
    if (ids === undefined) return null;
    let lo = 0;
    let hi = ids.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((this.startMs[ids[mid] as number] as number) < t) lo = mid + 1;
      else hi = mid;
    }
    const i = ids[lo - 1];
    if (i === undefined) return null;
    const start = this.startMs[i] as number;
    const end = this.endMs[i] as number;
    const f0 = this.fromShare[i] as number;
    const f1 = this.toShare[i] as number;
    const moving = end > t;
    return {
      pool,
      from: this.places[this.from[i] as number] ?? "",
      to: this.places[this.to[i] as number] ?? "",
      progress: moving ? f0 + ((f1 - f0) * (t - start)) / (end - start) : f1,
      moving,
      waiting: !moving && f1 > 0 && f1 < 1,
    };
  }

  /** The walks under way at `t` (started before it, not yet arrived), in id order. */
  at(t: number): WalkAt[] {
    let hi = this.startMs.length;
    let lo = 0;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((this.startMs[mid] as number) < t) lo = mid + 1;
      else hi = mid;
    }
    const out: WalkAt[] = [];
    for (let i = lo - 1; i >= 0; i--) {
      const start = this.startMs[i] as number;
      if (start < t - this.longest) break;
      const end = this.endMs[i] as number;
      if ((this.pool[i] as number) < 0 || end <= t) continue;
      const f0 = this.fromShare[i] as number;
      const f1 = this.toShare[i] as number;
      out.push({
        pool: this.places[this.pool[i] as number] ?? "",
        from: this.places[this.from[i] as number] ?? "",
        to: this.places[this.to[i] as number] ?? "",
        progress: f0 + ((f1 - f0) * (t - start)) / (end - start),
      });
    }
    return out.reverse();
  }
}

/** Where one device unit is at some time, in its object's own metres (along, across, up). */
export interface DeviceAt {
  readonly object: string;
  readonly unit: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Device moves, dense by move id; moves start in time order. Between moves a unit stands where
 * its last move ended; before its first it stands where that move starts.
 */
class DeviceStore {
  readonly object: string[] = [];
  readonly unit: number[] = [];
  readonly startMs: number[] = [];
  readonly endMs: number[] = [];
  readonly from: [number, number, number][] = [];
  readonly to: [number, number, number][] = [];
  /** Every object and unit seen, as "object unit". */
  private readonly units = new Set<string>();

  merge(d: MotionDevices, objects: readonly string[]): void {
    for (let i = 0; i < d.id.length; i++) {
      const id = d.id[i] as number;
      while (this.startMs.length < id) {
        this.object.push("");
        this.unit.push(-1);
        this.startMs.push(0);
        this.endMs.push(0);
        this.from.push([0, 0, 0]);
        this.to.push([0, 0, 0]);
      }
      this.object[id] = objects[d.object[i] as number] ?? "";
      this.unit[id] = d.unit[i] as number;
      this.startMs[id] = d.startMs[i] as number;
      this.endMs[id] = d.endMs[i] as number;
      this.from[id] = [d.fromX[i] as number, d.fromY[i] as number, d.fromZ[i] as number];
      this.to[id] = [d.toX[i] as number, d.toY[i] as number, d.toZ[i] as number];
      this.units.add(`${this.object[id]} ${this.unit[id]}`);
    }
  }

  /** Every unit that has moved at all, where it is at `t`, in object and unit order. */
  at(t: number): DeviceAt[] {
    let hi = this.startMs.length;
    let lo = 0;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((this.startMs[mid] as number) < t) lo = mid + 1;
      else hi = mid;
    }
    const where = new Map<string, DeviceAt>();
    const place = (i: number) => {
      const object = this.object[i] as string;
      const key = `${object} ${this.unit[i]}`;
      if (object === "" || where.has(key)) return;
      const start = this.startMs[i] as number;
      const end = this.endMs[i] as number;
      const k = start >= t ? 0 : end <= t ? 1 : (t - start) / (end - start);
      const a = this.from[i] as [number, number, number];
      const b = this.to[i] as [number, number, number];
      where.set(key, {
        object,
        unit: this.unit[i] as number,
        x: a[0] + (b[0] - a[0]) * k,
        y: a[1] + (b[1] - a[1]) * k,
        z: a[2] + (b[2] - a[2]) * k,
      });
    };
    // The latest move begun before `t` says where each unit is; units yet to move stand where
    // their first move starts.
    for (let i = lo - 1; i >= 0 && where.size < this.units.size; i--) place(i);
    for (let i = lo; i < this.startMs.length && where.size < this.units.size; i++) place(i);
    return [...where.values()].sort((p, q) =>
      p.object === q.object ? p.unit - q.unit : p.object < q.object ? -1 : 1,
    );
  }
}

/**
 * Whether stay `s` holds its entity at time `t`, with the snapshot's convention:
 * the state at `t` is the state after every event before `t` and none at `t`.
 */
function stayActiveAt(store: MotionStore, s: number, t: number): boolean {
  if ((store.object[s] as number) < 0) return false;
  const a = store.inMs[s] as number;
  const b = store.outMs[s] as number;
  return a < t && (b < 0 || b >= t);
}

/** The stays active at one time, grouped by object and in arrival order within each. */
export interface ActiveStays {
  count: number;
  /** Stay ids, sorted by object, then entry time, then id. */
  readonly stay: Int32Array;
  /** Position of each among the stays in its object (0: the earliest to arrive). */
  readonly rank: Int32Array;
  /** How many stays its object holds. */
  readonly of: Int32Array;
}

export function activeStays(capacity: number): ActiveStays {
  return {
    count: 0,
    stay: new Int32Array(capacity),
    rank: new Int32Array(capacity),
    of: new Int32Array(capacity),
  };
}

/**
 * Finds the stays active at any time in O(active + stays starting in one bucket).
 * Stays begin in time order, so the ones starting in `[k·bucket, t)` are one run of
 * ids; each bucket start keeps the ids active there. Built once per store version.
 */
export class MotionIndex {
  readonly store: MotionStore;
  readonly bucketMs: number;
  private readonly version: number;
  /** First stay id starting at or after each bucket start. */
  private readonly firstAt: Int32Array;
  /** Stay ids active at each bucket start: `open[openStart[k] .. openStart[k+1])`. */
  private readonly open: Int32Array;
  private readonly openStart: Int32Array;

  constructor(store: MotionStore, bucketMs = 60_000) {
    this.store = store;
    this.bucketMs = bucketMs;
    this.version = store.version;
    const buckets = Math.floor(store.nowMs / bucketMs) + 2;
    this.firstAt = new Int32Array(buckets);
    const lists: number[][] = Array.from({ length: buckets }, () => []);
    let s = 0;
    for (let k = 0; k < buckets; k++) {
      const start = k * bucketMs;
      while (s < store.count && (store.inMs[s] as number) < start) s++;
      this.firstAt[k] = s;
    }
    for (let id = 0; id < store.count; id++) {
      if ((store.object[id] as number) < 0) continue;
      const a = store.inMs[id] as number;
      const b = store.outMs[id] as number;
      const last = b < 0 ? buckets - 1 : Math.min(buckets - 1, Math.floor(b / bucketMs));
      for (let k = Math.floor(a / bucketMs) + 1; k <= last; k++) {
        if (stayActiveAt(store, id, k * bucketMs)) lists[k]?.push(id);
      }
    }
    this.openStart = new Int32Array(buckets + 1);
    lists.forEach((l, k) => {
      this.openStart[k + 1] = (this.openStart[k] as number) + l.length;
    });
    this.open = Int32Array.from(lists.flat());
  }

  /** Whether the store changed since this index was built. */
  get stale(): boolean {
    return this.store.version !== this.version;
  }

  /** Fills `out` with the stays active at `t`, grouped and ranked (see `ActiveStays`). */
  at(t: number, out: ActiveStays): void {
    const store = this.store;
    const k = Math.max(0, Math.min(this.firstAt.length - 1, Math.floor(t / this.bucketMs)));
    let n = 0;
    const cap = out.stay.length;
    for (let i = this.openStart[k] as number; i < (this.openStart[k + 1] as number); i++) {
      const s = this.open[i] as number;
      if (n < cap && stayActiveAt(store, s, t)) out.stay[n++] = s;
    }
    for (let s = this.firstAt[k] as number; s < store.count; s++) {
      if ((store.inMs[s] as number) >= t) break;
      if (n < cap && stayActiveAt(store, s, t)) out.stay[n++] = s;
    }
    out.count = n;
    const view = out.stay.subarray(0, n);
    view.sort((x, y) => {
      const d = (store.object[x] as number) - (store.object[y] as number);
      if (d !== 0) return d;
      const e = (store.inMs[x] as number) - (store.inMs[y] as number);
      return e !== 0 ? e : x - y;
    });
    let start = 0;
    for (let i = 0; i <= n; i++) {
      if (
        i === n ||
        store.object[out.stay[i] as number] !== store.object[out.stay[start] as number]
      ) {
        for (let j = start; j < i; j++) {
          out.rank[j] = j - start;
          out.of[j] = i - start;
        }
        start = i;
      }
    }
  }
}
