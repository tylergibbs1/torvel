import type { SampleStat, Sketch, TimeWeightedStat } from "@torvel/contracts";
import { SketchRecorder } from "./sketch-recorder.ts";

/** Piecewise-constant signal integrated over time since the last reset. */
export class TimeWeighted {
  private value: number;
  private last: number;
  private area = 0;
  private start: number;
  private peak: number;

  constructor(t0: number, initial = 0) {
    this.value = initial;
    this.last = t0;
    this.start = t0;
    this.peak = initial;
  }

  get current(): number {
    return this.value;
  }

  set(t: number, v: number): void {
    this.area += this.value * (t - this.last);
    this.last = t;
    this.value = v;
    if (v > this.peak) this.peak = v;
  }

  add(t: number, delta: number): void {
    this.set(t, this.value + delta);
  }

  reset(t: number): void {
    this.area = 0;
    this.last = t;
    this.start = t;
    this.peak = this.value;
  }

  /** Integral of the signal over [start, now]. */
  integral(now: number): number {
    return this.area + this.value * (now - this.last);
  }

  stat(now: number): TimeWeightedStat {
    const len = now - this.start;
    return { mean: len > 0 ? this.integral(now) / len : null, max: this.peak, final: this.value };
  }
}

/** Running mean/variance (Welford) with min and max. */
export class SampleAccumulator {
  private n = 0;
  private sum = 0;
  private mean = 0;
  private m2 = 0;
  private lo = Number.POSITIVE_INFINITY;
  private hi = Number.NEGATIVE_INFINITY;
  private tally: SketchRecorder | null = null;
  private tallyScale = 1;

  /** Also keep every value, times `scale`, in a quantile sketch (opt-in: costs a log per value). */
  track(scale: number): void {
    this.tally = new SketchRecorder();
    this.tallyScale = scale;
  }

  /** The tracked values' sketch; null when not tracked or empty. */
  sketch(): Sketch | null {
    return this.tally?.sketch() ?? null;
  }

  get count(): number {
    return this.n;
  }

  /** Sum of the values since the last reset. */
  get total(): number {
    return this.sum;
  }

  add(x: number): void {
    this.n++;
    this.sum += x;
    const d = x - this.mean;
    this.mean += d / this.n;
    this.m2 += d * (x - this.mean);
    if (x < this.lo) this.lo = x;
    if (x > this.hi) this.hi = x;
    this.tally?.add(x * this.tallyScale);
  }

  reset(): void {
    this.tally?.reset();
    this.n = 0;
    this.sum = 0;
    this.mean = 0;
    this.m2 = 0;
    this.lo = Number.POSITIVE_INFINITY;
    this.hi = Number.NEGATIVE_INFINITY;
  }

  /** Statistic with every value multiplied by `scale`, or null when empty. */
  stat(scale: number): SampleStat | null {
    if (this.n === 0) return null;
    return {
      count: this.n,
      mean: this.mean * scale,
      stdDev: this.n > 1 ? Math.sqrt(this.m2 / (this.n - 1)) * scale : null,
      min: this.lo * scale,
      max: this.hi * scale,
    };
  }
}

/** Time spent in each of a fixed set of states. */
export class StateClock<S extends string> {
  private readonly durations: Map<S, number>;
  private state: S;
  private since: number;

  constructor(states: readonly S[], initial: S, t0: number) {
    this.durations = new Map(states.map((s) => [s, 0]));
    this.state = initial;
    this.since = t0;
  }

  get current(): S {
    return this.state;
  }

  set(t: number, s: S): void {
    if (s === this.state) return;
    this.durations.set(this.state, (this.durations.get(this.state) ?? 0) + (t - this.since));
    this.state = s;
    this.since = t;
  }

  reset(t: number): void {
    for (const k of this.durations.keys()) this.durations.set(k, 0);
    this.since = t;
  }

  read(now: number, scale: number): Record<S, number> {
    const out = {} as Record<S, number>;
    for (const [k, v] of this.durations) {
      out[k] = (v + (k === this.state ? now - this.since : 0)) * scale;
    }
    return out;
  }
}

/** Integral of a piecewise-constant signal over equal buckets of [start, end). */
export class BucketSeries {
  private readonly area: number[];
  private readonly width: number;
  private readonly start: number;
  private readonly end: number;

  constructor(start: number, end: number, buckets: number) {
    this.start = start;
    this.end = end;
    this.width = (end - start) / buckets;
    this.area = new Array<number>(buckets).fill(0);
  }

  /** Adds `value` held over [from, to), clipped to the series window. */
  add(from: number, to: number, value: number): void {
    if (value === 0) return;
    let a = Math.max(from, this.start);
    const b = Math.min(to, this.end);
    while (a < b) {
      const i = Math.min(this.area.length - 1, Math.floor((a - this.start) / this.width));
      const bucketEnd = i === this.area.length - 1 ? this.end : this.start + (i + 1) * this.width;
      const stop = Math.min(b, bucketEnd);
      this.area[i] = (this.area[i] ?? 0) + value * (stop - a);
      a = stop;
    }
  }

  /** Mean of the signal per bucket. */
  means(): number[] {
    return this.area.map((x) => x / this.width);
  }

  get bucketWidth(): number {
    return this.width;
  }
}
