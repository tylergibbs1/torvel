import {
  HISTORY_STATES,
  type HistoryDataset,
  type MergedObjectSegment,
  type MergedSystemSegment,
  type ObjectLane,
  type ObjectState,
  type RunHistory,
  type SystemLane,
} from "@torvel/contracts";

/**
 * A run's recorded history on the client, built from the chunks a source
 * pushes. Each chunk lane replaces the buffer's segments from the chunk
 * lane's first start on, so segments that grew or were merged since arrive in
 * their latest form and nothing is resampled. Mutated in place for cost;
 * `version` goes up on every change.
 */
export class RunHistoryBuffer {
  private data: RunHistory | null = null;
  version = 0;

  /** The history so far (null before the first chunk). Read-only: the buffer owns it. */
  get current(): Readonly<RunHistory> | null {
    return this.data;
  }

  /** Segments held over all lanes: what the client's memory grows with. */
  get segments(): number {
    const h = this.data;
    if (h === null) return 0;
    let n = h.system.t.length;
    for (const lane of Object.values(h.objects)) n += lane.t.length;
    return n;
  }

  /** Drops everything (a new run, or a stopped one). */
  clear(): void {
    if (this.data === null) return;
    this.data = null;
    this.version++;
  }

  /** Replaces the whole history (a fresh window read, e.g. after the buffer grew too large). */
  replace(history: RunHistory): void {
    this.data = structuredClone(history);
    this.version++;
  }

  /** Splices a pushed chunk in, lane by lane. */
  apply(chunk: RunHistory): void {
    const h = this.data;
    if (h === null) {
      this.replace(chunk);
      return;
    }
    h.toMs = chunk.toMs;
    h.nowMs = chunk.nowMs;
    h.horizonMs = chunk.horizonMs;
    h.warmupMs = chunk.warmupMs;
    h.resolutionMs = Math.max(h.resolutionMs, chunk.resolutionMs);
    for (const [id, lane] of Object.entries(chunk.objects) as [
      keyof typeof h.objects,
      ObjectLane,
    ][]) {
      const mine = h.objects[id];
      if (mine === undefined) h.objects[id] = structuredClone(lane);
      else spliceObject(mine, lane);
    }
    spliceSystem(h.system, chunk.system);
    if (chunk.datasets !== undefined) {
      if (h.datasets === undefined) h.datasets = {};
      const mine = h.datasets;
      for (const [id, d] of Object.entries(chunk.datasets) as [keyof typeof mine, HistoryDataset][])
        mine[id] = spliceDataset(mine[id], d, chunk.fromMs);
    }
    this.version++;
  }
}

/** Most points the client keeps per dataset; past it every other point is dropped. */
export const MAX_DATASET_POINTS = 20_000;

/** A dataset's points before `from`, then the chunk's from `from` on (they may have changed). */
function spliceDataset(
  mine: HistoryDataset | undefined,
  theirs: HistoryDataset,
  from: number,
): HistoryDataset {
  if (mine === undefined) return structuredClone(theirs);
  const at = firstAtOrAfter(mine.t, from);
  mine.t.splice(at, Infinity, ...theirs.t);
  mine.v.splice(at, Infinity, ...theirs.v);
  if (mine.t.length > MAX_DATASET_POINTS) {
    // Keep the last point: it is the value in force now.
    const keep = (_: number, i: number, all: readonly number[]) =>
      i % 2 === 0 || i === all.length - 1;
    mine.t = mine.t.filter(keep);
    mine.v = mine.v.filter(keep);
  }
  return mine;
}

/** Index of the first segment starting at or after `t`. */
function firstAtOrAfter(ts: readonly number[], t: number): number {
  let lo = 0;
  let hi = ts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((ts[mid] as number) < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function spliceMerged<M extends { i: number }>(mine: M[], theirs: readonly M[], at: number): M[] {
  return [...mine.filter((m) => m.i < at), ...theirs.map((m) => ({ ...m, i: m.i + at }))];
}

function spliceObject(mine: ObjectLane, theirs: ObjectLane): void {
  const start = theirs.t[0];
  if (start === undefined) return;
  const at = firstAtOrAfter(mine.t, start);
  mine.t.splice(at, Infinity, ...theirs.t);
  mine.state.splice(at, Infinity, ...theirs.state);
  mine.occupancy.splice(at, Infinity, ...theirs.occupancy);
  mine.merged = spliceMerged<MergedObjectSegment>(mine.merged, theirs.merged, at);
}

function spliceSystem(mine: SystemLane, theirs: SystemLane): void {
  const start = theirs.t[0];
  if (start === undefined) return;
  const at = firstAtOrAfter(mine.t, start);
  mine.t.splice(at, Infinity, ...theirs.t);
  mine.wip.splice(at, Infinity, ...theirs.wip);
  mine.arrived.splice(at, Infinity, ...theirs.arrived);
  mine.completed.splice(at, Infinity, ...theirs.completed);
  mine.cycleTimeMs.splice(at, Infinity, ...theirs.cycleTimeMs);
  mine.merged = spliceMerged<MergedSystemSegment>(mine.merged, theirs.merged, at);
}

/* ---------------- windows: one summary per pixel column ---------------- */

/** One column of a lane: exact totals over `[startMs, endMs)`. */
export interface LaneColumn {
  readonly startMs: number;
  readonly endMs: number;
  /** Time per state, ms, indexed like `HISTORY_STATES`; sums to the covered part of the column. */
  readonly stateMs: readonly number[];
  /** The state held longest in the column; null where the lane has no data. */
  readonly state: ObjectState | null;
  readonly occupancyMean: number;
  readonly occupancyMax: number;
}

export interface WindowRequest {
  readonly fromMs: number;
  readonly toMs: number;
  /** Columns to cut the window into (e.g. its pixel width). */
  readonly columns: number;
}

/**
 * Cuts one lane into `columns` equal columns of `[fromMs, toMs)`. Time in a
 * merged segment is spread evenly over the segment (its totals stay exact;
 * only where inside it each state fell is unknown); everything else is exact.
 */
export function laneColumns(lane: ObjectLane, endMs: number, w: WindowRequest): LaneColumn[] {
  const n = Math.max(1, Math.floor(w.columns));
  const width = (w.toMs - w.fromMs) / n;
  const stateMs = Array.from({ length: n }, () => HISTORY_STATES.map(() => 0));
  const area = new Array<number>(n).fill(0);
  const max = new Array<number>(n).fill(0);
  const merged = new Map(lane.merged.map((m) => [m.i, m]));
  if (width > 0) {
    lane.t.forEach((start, i) => {
      const end = Math.min(lane.t[i + 1] ?? endMs, w.toMs);
      const from = Math.max(start, w.fromMs);
      if (end <= from) return;
      const len = (lane.t[i + 1] ?? endMs) - start;
      const m = merged.get(i);
      const first = Math.floor((from - w.fromMs) / width);
      const last = Math.min(n - 1, Math.ceil((end - w.fromMs) / width) - 1);
      for (let c = first; c <= last; c++) {
        const a = Math.max(from, w.fromMs + c * width);
        const b = Math.min(end, w.fromMs + (c + 1) * width);
        if (b <= a) continue;
        const share = b - a;
        const col = stateMs[c] as number[];
        if (m) {
          m.stateMs.forEach((ms, k) => {
            col[k] = (col[k] ?? 0) + (len > 0 ? (ms * share) / len : 0);
          });
          area[c] = (area[c] ?? 0) + m.occupancyMean * share;
          max[c] = Math.max(max[c] ?? 0, m.occupancyMax);
        } else {
          const k = lane.state[i] ?? 0;
          col[k] = (col[k] ?? 0) + share;
          const q = lane.occupancy[i] ?? 0;
          area[c] = (area[c] ?? 0) + q * share;
          max[c] = Math.max(max[c] ?? 0, q);
        }
      }
    });
  }
  return stateMs.map((col, c) => {
    const covered = col.reduce((x, y) => x + y, 0);
    let longest = -1;
    col.forEach((ms, k) => {
      if (ms > 0 && (longest < 0 || ms > (col[longest] ?? 0))) longest = k;
    });
    return {
      startMs: w.fromMs + c * width,
      endMs: w.fromMs + (c + 1) * width,
      stateMs: col,
      state: longest < 0 ? null : (HISTORY_STATES[longest] ?? null),
      occupancyMean: covered > 0 ? (area[c] ?? 0) / covered : 0,
      occupancyMax: max[c] ?? 0,
    };
  });
}

/** One lane's exact totals over `[fromMs, toMs)`; from `warmupMs` on gives post-warm-up statistics. */
export function laneStats(
  lane: ObjectLane,
  endMs: number,
  fromMs: number,
  toMs: number,
): LaneColumn {
  return laneColumns(lane, endMs, { fromMs, toMs, columns: 1 })[0] as LaneColumn;
}

/**
 * What a lane held at `t`: exact inside an exact segment; inside a merged one
 * only the segment's totals are known, not the order of states within it.
 */
export type LaneValue =
  | { readonly exact: true; readonly state: ObjectState; readonly occupancy: number }
  | { readonly exact: false; readonly segment: MergedObjectSegment };

/** The lane's value at `t`, or null before its first segment. */
export function valueAt(lane: ObjectLane, t: number): LaneValue | null {
  let i = firstAtOrAfter(lane.t, t);
  if (lane.t[i] !== t) i -= 1;
  if (i < 0) return null;
  const segment = lane.merged.find((m) => m.i === i);
  if (segment) return { exact: false, segment };
  return {
    exact: true,
    state: HISTORY_STATES[lane.state[i] ?? 0] ?? "idle",
    occupancy: lane.occupancy[i] ?? 0,
  };
}

/* ---------------- KPI trends ---------------- */

/** The KPIs that get a trend line. */
export const TREND_KPIS = ["throughputPerHour", "wip", "meanCycleTimeMin", "utilization"] as const;
export type TrendKpi = (typeof TREND_KPIS)[number];

/**
 * Each KPI per equal bucket of model time, oldest first: throughput of the
 * completions in the bucket, time-weighted mean WIP, mean cycle time of the
 * bucket's completions (NaN without any) and mean busy share of the
 * processors. Exact aggregates of the recorded history, not samples.
 */
export interface KpiTrend {
  /** End of each bucket, seconds of model time. */
  readonly times: readonly number[];
  readonly series: Readonly<Record<TrendKpi, readonly number[]>>;
}

export const EMPTY_TREND: KpiTrend = {
  times: [],
  series: { throughputPerHour: [], wip: [], meanCycleTimeMin: [], utilization: [] },
};

const BUSY = HISTORY_STATES.indexOf("busy");

/** Spreads `amount` over the buckets overlapping `[from, to)` in proportion to overlap. */
function spread(into: number[], width: number, from: number, to: number, perMs: number): void {
  if (to <= from || width <= 0) return;
  const first = Math.floor(from / width);
  const last = Math.min(into.length - 1, Math.ceil(to / width) - 1);
  for (let b = first; b <= last; b++) {
    const overlap = Math.min(to, (b + 1) * width) - Math.max(from, b * width);
    if (overlap > 0) into[b] = (into[b] ?? 0) + perMs * overlap;
  }
}

/** KPI trend over `[0, nowMs)` in `buckets` buckets. */
export function kpiTrend(h: Readonly<RunHistory>, buckets: number): KpiTrend {
  const now = h.nowMs;
  if (now <= 0 || buckets < 1) return EMPTY_TREND;
  const n = Math.floor(buckets);
  const width = now / n;
  const zeros = () => new Array<number>(n).fill(0);
  const wipArea = zeros();
  const completed = zeros();
  const cycleMs = zeros();
  const sys = h.system;
  const sysMerged = new Map(sys.merged.map((m) => [m.i, m]));
  sys.t.forEach((start, i) => {
    const end = sys.t[i + 1] ?? now;
    const m = sysMerged.get(i);
    spread(wipArea, width, start, end, m ? m.wipMean : (sys.wip[i] ?? 0));
    const b = Math.min(n - 1, Math.floor(start / width));
    completed[b] = (completed[b] ?? 0) + (sys.completed[i] ?? 0);
    cycleMs[b] = (cycleMs[b] ?? 0) + (sys.cycleTimeMs[i] ?? 0);
  });
  const busy = zeros();
  let processors = 0;
  for (const lane of Object.values(h.objects)) {
    if (lane.kind !== "processor") continue;
    processors++;
    const merged = new Map(lane.merged.map((m) => [m.i, m]));
    lane.t.forEach((start, i) => {
      const end = lane.t[i + 1] ?? now;
      const m = merged.get(i);
      const len = end - start;
      if (m) spread(busy, width, start, end, len > 0 ? (m.stateMs[BUSY] ?? 0) / len : 0);
      else if (lane.state[i] === BUSY) spread(busy, width, start, end, 1);
    });
  }
  const times = Array.from({ length: n }, (_, b) => ((b + 1) * width) / 1000);
  return {
    times,
    series: {
      throughputPerHour: completed.map((c) => (c / width) * 3_600_000),
      wip: wipArea.map((a) => a / width),
      meanCycleTimeMin: completed.map((c, b) =>
        c > 0 ? (cycleMs[b] ?? 0) / c / 60_000 : Number.NaN,
      ),
      utilization: busy.map((ms) => (processors > 0 ? ms / width / processors : 0)),
    },
  };
}
