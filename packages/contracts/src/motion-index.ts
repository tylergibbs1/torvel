import type { MotionLog } from "./motion.ts";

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
  /** Bumped by every merge that changed something; readers rebuild their index on change. */
  version = 0;

  merge(log: MotionLog): void {
    if (this.objects.length === 0) this.objects = log.objects;
    this.complete = this.complete && log.complete;
    this.nowMs = Math.max(this.nowMs, log.nowMs);
    for (let i = 0; i < log.id.length; i++) {
      const s = log.id[i] as number;
      if (s >= this.entity.length) this.grow(s + 1);
      this.entity[s] = log.entity[i] as number;
      this.object[s] = log.object[i] as number;
      this.inMs[s] = log.inMs[i] as number;
      this.doneMs[s] = log.doneMs[i] as number;
      this.outMs[s] = log.outMs[i] as number;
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
    const o = new Int32Array(size);
    o.set(this.object);
    this.object = o;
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
