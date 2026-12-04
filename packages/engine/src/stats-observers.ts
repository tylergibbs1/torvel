import type { DatasetSeries, HistoryDataset, ObjectId, StatisticResult } from "@torvel/contracts";
import type { Entity } from "./entity.ts";
import {
  type EngineExpr,
  type ExprEnv,
  evaluate,
  MISSING,
  type Probe,
  type ProbeReader,
} from "./expr/index.ts";
import type { FlowNode } from "./nodes/flow-node.ts";
import type { PoolRuntime } from "./nodes/pool.ts";
import type { Pcg32 } from "./rng.ts";
import type { SystemStats } from "./system-stats.ts";

// Datasets and user statistics (docs/simulation-semantics.md, "Observers"). They read the model
// after events and never schedule, draw or change anything, so a run with them has the same
// events, trace and metrics as one without.

/** How an observer's value becomes a number: durations in seconds, conditions 1 or 0. */
export type ObserverUnit = "number" | "s";

export interface EngineDataset {
  readonly id: string;
  readonly expr: EngineExpr;
  readonly unit: ObserverUnit;
  /** Ticks between samples from time 0; null samples on change. */
  readonly everyTicks: number | null;
  readonly maxPoints: number;
}

export type EngineStatistic =
  | {
      readonly kind: "tally";
      readonly id: string;
      /** Flow node whose entering entities feed it. */
      readonly at: number;
      readonly value: EngineExpr;
      readonly when: EngineExpr | null;
      readonly unit: ObserverUnit;
    }
  | {
      readonly kind: "level";
      readonly id: string;
      readonly value: EngineExpr;
      readonly unit: ObserverUnit;
    };

/** What a model observes; compiled by `@torvel/model` from `datasets[]` and `statistics[]`. */
export interface EngineObservers {
  readonly datasets: readonly EngineDataset[];
  readonly statistics: readonly EngineStatistic[];
}

const MS_TO_S = 1 / 1000;

/** The running model as the state functions read it. */
export class SimProbes implements ProbeReader {
  private readonly nodes: readonly FlowNode[];
  private readonly pools: readonly PoolRuntime[];
  private readonly system: SystemStats;

  constructor(nodes: readonly FlowNode[], pools: readonly PoolRuntime[], system: SystemStats) {
    this.nodes = nodes;
    this.pools = pools;
    this.system = system;
  }

  read(p: Probe): number | string {
    switch (p.kind) {
      case "wip":
        return this.system.inSystem;
      case "completed":
        return this.system.completions;
      case "arrivals":
        return this.system.arrivals;
      default: {
        const t = p.target;
        if (t.kind === "pool") {
          const pool = this.pools[t.index] as PoolRuntime;
          return p.kind === "state" ? pool.state() : pool.inUseNow;
        }
        const node = this.nodes[t.index] as FlowNode;
        switch (p.kind) {
          case "contents":
            return node.occupancyNow;
          case "entered":
            return node.enteredCount;
          case "exited":
            return node.exitedCount;
          case "state":
            return node.state();
        }
      }
    }
  }
}

/** Points kept to at most `max`, thinned evenly: see `DatasetSeries`. */
class ThinnedSeries {
  readonly times: number[] = [];
  readonly values: number[] = [];
  stride = 1;
  samples = 0;
  private readonly max: number;

  constructor(max: number) {
    this.max = max;
  }

  offer(t: number, v: number): void {
    if (this.samples++ % this.stride !== 0) return;
    this.times.push(t);
    this.values.push(v);
    if (this.times.length <= this.max) return;
    let w = 0;
    for (let r = 0; r < this.times.length; r += 2, w++) {
      this.times[w] = this.times[r] as number;
      this.values[w] = this.values[r] as number;
    }
    this.times.length = w;
    this.values.length = w;
    this.stride *= 2;
  }
}

class DatasetRecorder {
  readonly spec: EngineDataset;
  readonly series: ThinnedSeries;
  /** The value in force now; NaN until first read, so the first reading always starts a point. */
  current = Number.NaN;
  /** Change sampling: a change at the current instant, offered once time moves on. */
  private pending: { t: number; v: number } | null = null;
  private lastOffered: number | null = null;
  private nextSample = 0;

  constructor(spec: EngineDataset) {
    this.spec = spec;
    this.series = new ThinnedSeries(spec.maxPoints);
  }

  /** The value after the events at `now`; on change sampling, a new value starts a point. */
  changed(now: number, v: number): void {
    this.current = v;
    if (this.spec.everyTicks !== null) return;
    if (this.pending !== null && this.pending.t < now) this.flush();
    this.pending = { t: now, v };
  }

  /** Interval samples due before `to`, at the value in force since the last event. */
  advance(to: number): void {
    const every = this.spec.everyTicks;
    if (every === null) {
      if (this.pending !== null && this.pending.t < to) this.flush();
      return;
    }
    while (this.nextSample < to) {
      this.series.offer(this.nextSample, this.current);
      this.nextSample += every;
    }
  }

  /**
   * Points with time in [from, to] as they would be kept if the run ended at `now`, without
   * changing what is recorded: a run read mid-way records exactly what it would unread.
   */
  pointsIn(from: number, to: number, now: number): { t: number[]; v: number[] } {
    const t: number[] = [];
    const v: number[] = [];
    const keep = (at: number, value: number) => {
      if (at < from || at > to) return;
      t.push(at);
      v.push(value);
    };
    this.series.times.forEach((at, i) => {
      keep(at, this.series.values[i] as number);
    });
    const every = this.spec.everyTicks;
    if (every === null) {
      const p = this.pending;
      if (p !== null && p.v !== this.lastOffered) keep(p.t, p.v);
    } else {
      for (let at = this.nextSample; at < now; at += every) keep(at, this.current);
    }
    return { t, v };
  }

  flush(): void {
    const p = this.pending;
    this.pending = null;
    if (p === null || p.v === this.lastOffered) return;
    this.series.offer(p.t, p.v);
    this.lastOffered = p.v;
  }
}

/** Running count, sum, min and max of tally values. */
class TallyRecorder {
  count = 0;
  sum = 0;
  min = Number.POSITIVE_INFINITY;
  max = Number.NEGATIVE_INFINITY;

  add(x: number): void {
    this.count++;
    this.sum += x;
    if (x < this.min) this.min = x;
    if (x > this.max) this.max = x;
  }

  reset(): void {
    this.count = 0;
    this.sum = 0;
    this.min = Number.POSITIVE_INFINITY;
    this.max = Number.NEGATIVE_INFINITY;
  }
}

/** A piecewise-constant value integrated over the window, with its least and greatest values. */
class LevelRecorder {
  value = 0;
  private area = 0;
  private last = 0;
  private start = 0;
  min = 0;
  max = 0;

  set(t: number, v: number): void {
    this.area += this.value * (t - this.last);
    this.last = t;
    this.value = v;
    if (v < this.min) this.min = v;
    if (v > this.max) this.max = v;
  }

  reset(t: number): void {
    this.area = 0;
    this.last = t;
    this.start = t;
    this.min = this.value;
    this.max = this.value;
  }

  mean(now: number): number | null {
    const len = now - this.start;
    return len > 0 ? (this.area + this.value * (now - this.last)) / len : null;
  }
}

type TallyEntry = {
  readonly spec: Extract<EngineStatistic, { kind: "tally" }>;
  readonly acc: TallyRecorder;
};
type LevelEntry = {
  readonly spec: Extract<EngineStatistic, { kind: "level" }>;
  readonly acc: LevelRecorder;
};

/** Records a model's datasets and statistics while it runs. */
export class ObserverRecorder {
  private readonly datasets: DatasetRecorder[];
  /** Every statistic in model order. */
  private readonly statistics: (TallyEntry | LevelEntry)[];
  private readonly levels: LevelEntry[];
  /** Tallies by the id of the node whose entering entities feed them. */
  private readonly talliesAt = new Map<ObjectId, TallyEntry[]>();
  private readonly probes: ProbeReader;
  private readonly rng: Pcg32;

  constructor(
    observers: EngineObservers,
    nodes: readonly FlowNode[],
    probes: ProbeReader,
    rng: Pcg32,
  ) {
    this.probes = probes;
    this.rng = rng;
    this.datasets = observers.datasets.map((d) => new DatasetRecorder(d));
    this.statistics = observers.statistics.map((spec) =>
      spec.kind === "tally"
        ? { spec, acc: new TallyRecorder() }
        : { spec, acc: new LevelRecorder() },
    );
    this.levels = this.statistics.filter((x): x is LevelEntry => x.spec.kind === "level");
    for (const x of this.statistics) {
      if (x.spec.kind !== "tally") continue;
      const id = (nodes[x.spec.at] as FlowNode).id;
      this.talliesAt.set(id, [...(this.talliesAt.get(id) ?? []), x as TallyEntry]);
    }
  }

  private env(now: number, entity: Entity | null): ExprEnv {
    return { entity, now, rng: this.rng, probes: this.probes };
  }

  private read(e: EngineExpr, unit: ObserverUnit, env: ExprEnv): number | null {
    const v = evaluate(e, env, "observer");
    if (v === MISSING || typeof v === "string") return null;
    const n = typeof v === "boolean" ? (v ? 1 : 0) : v;
    if (!Number.isFinite(n)) return null;
    return unit === "s" ? n * MS_TO_S : n;
  }

  /**
   * The values at the start: read once, then statistics start from them (a level's minimum is
   * its first value, not 0).
   */
  start(now: number): void {
    this.observe(now);
    this.reset(now);
  }

  /** Reads every dataset and level after the events at `now`. */
  observe(now: number): void {
    const env = this.env(now, null);
    for (const d of this.datasets) {
      const v = this.read(d.spec.expr, d.spec.unit, env);
      if (v !== null && v !== d.current) d.changed(now, v);
    }
    for (const l of this.levels) {
      const v = this.read(l.spec.value, l.spec.unit, env);
      if (v !== null && v !== l.acc.value) l.acc.set(now, v);
    }
  }

  /** The clock moves on to `to`: interval samples fall due, changes at the old instant are kept. */
  advance(to: number): void {
    for (const d of this.datasets) d.advance(to);
  }

  /** An entity entered node `objectId` now. */
  entered(objectId: ObjectId, e: Entity, now: number): void {
    const tallies = this.talliesAt.get(objectId);
    if (tallies === undefined) return;
    const env = this.env(now, e);
    for (const t of tallies) {
      if (t.spec.when !== null && evaluate(t.spec.when, env, "observer") !== true) continue;
      const v = this.read(t.spec.value, t.spec.unit, env);
      if (v !== null) t.acc.add(v);
    }
  }

  /** Statistics restart at the end of the warm-up; datasets keep the whole run. */
  reset(t: number): void {
    for (const x of this.statistics) {
      if (x.spec.kind === "tally") (x.acc as TallyRecorder).reset();
      else (x.acc as LevelRecorder).reset(t);
    }
  }

  /** Each dataset's points over [from, to] so far, in ms; reading changes nothing. */
  historyDatasets(from: number, to: number, now: number): Record<string, HistoryDataset> {
    const out: Record<string, HistoryDataset> = {};
    for (const d of this.datasets) {
      out[d.spec.id] = {
        sampling: d.spec.everyTicks === null ? "change" : "interval",
        unit: d.spec.unit,
        ...d.pointsIn(from, to, now),
      };
    }
    return out;
  }

  datasetResults(now: number): Record<string, DatasetSeries> {
    const out: Record<string, DatasetSeries> = {};
    for (const d of this.datasets) {
      d.advance(now);
      d.flush();
      out[d.spec.id] = {
        sampling: d.spec.everyTicks === null ? "change" : "interval",
        unit: d.spec.unit,
        timesSeconds: d.series.times.map((t) => t * MS_TO_S),
        values: [...d.series.values],
        stride: d.series.stride,
        samples: d.series.samples,
        final: Number.isNaN(d.current) ? 0 : d.current,
      };
    }
    return out;
  }

  statisticResults(now: number): Record<string, StatisticResult> {
    const out: Record<string, StatisticResult> = {};
    for (const x of this.statistics) {
      const s = x.spec;
      if (s.kind === "tally") {
        const acc = x.acc as TallyRecorder;
        const n = acc.count;
        out[s.id] = {
          kind: "tally",
          unit: s.unit,
          count: n,
          sum: acc.sum,
          mean: n > 0 ? acc.sum / n : null,
          min: n > 0 ? acc.min : null,
          max: n > 0 ? acc.max : null,
        };
      } else {
        const acc = x.acc as LevelRecorder;
        out[s.id] = {
          kind: "level",
          unit: s.unit,
          mean: acc.mean(now),
          min: acc.min,
          max: acc.max,
          final: acc.value,
        };
      }
    }
    return out;
  }
}
