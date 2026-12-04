import { SKETCH_RELATIVE_ACCURACY } from "@torvel/contracts";
import { Pcg32, runReplication, SketchRecorder } from "@torvel/engine";
import { loadSample } from "@torvel/fixtures";
import { planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import {
  batchMeans,
  mergeSketches,
  mser,
  sketchHistogram,
  sketchQuantile,
} from "../src/analysis/index.ts";

const rng = (seed: number) => new Pcg32(0, seed, 0, 54);
const normal = (r: Pcg32) =>
  Math.sqrt(-2 * Math.log(r.nextOpen01())) * Math.cos(2 * Math.PI * r.nextOpen01());

function sketchOf(values: readonly number[]) {
  const rec = new SketchRecorder();
  for (const v of values) rec.add(v);
  const s = rec.sketch();
  if (s === null) throw new Error("empty");
  return s;
}

describe("quantile sketch", () => {
  // Bar (set before measuring): every percentile 0..100 read from the sketch is within the
  // relative accuracy (1%) of the exact sorted value of the same rank, on exponential and
  // lognormal samples of 20 000 values, plus exact zeros.
  const samples = {
    exponential: (r: Pcg32) => -Math.log(r.nextOpen01()) * 300,
    lognormal: (r: Pcg32) => Math.exp(2 + 1.5 * normal(r)),
    withZeros: (r: Pcg32) => (r.nextOpen01() < 0.2 ? 0 : 1 + r.nextOpen01() * 9),
  };
  for (const [name, draw] of Object.entries(samples)) {
    it(`reads ${name} percentiles within the relative accuracy`, () => {
      const r = rng(7);
      const values = Array.from({ length: 20_000 }, () => draw(r));
      const sorted = [...values].sort((a, b) => a - b);
      const sketch = sketchOf(values);
      expect(sketch.count).toBe(values.length);
      for (let k = 0; k <= 100; k++) {
        const p = k / 100;
        const exact = sorted[Math.floor(p * (sorted.length - 1))] as number;
        const got = sketchQuantile(sketch, p);
        expect(Math.abs(got - exact)).toBeLessThanOrEqual(SKETCH_RELATIVE_ACCURACY * exact + 1e-12);
      }
    });
  }

  it("merges sketches as if the values were recorded together", () => {
    const r = rng(3);
    const a = Array.from({ length: 500 }, () => -Math.log(r.nextOpen01()));
    const b = Array.from({ length: 700 }, () => -Math.log(r.nextOpen01()) * 4);
    const merged = mergeSketches([sketchOf(a), sketchOf(b)]);
    const together = sketchOf([...a, ...b]);
    expect(merged?.indexes).toEqual(together.indexes);
    expect(merged?.counts).toEqual(together.counts);
    expect(merged?.count).toBe(together.count);
    expect(merged?.sum).toBeCloseTo(together.sum, 9);
    expect(mergeSketches([])).toBeNull();
  });

  it("puts every observation in exactly one histogram bin", () => {
    const r = rng(5);
    const sketch = sketchOf(Array.from({ length: 1000 }, () => r.nextOpen01() * 50));
    const h = sketchHistogram(sketch, 12);
    expect(h.counts).toHaveLength(12);
    expect(h.edges).toHaveLength(13);
    expect(h.counts.reduce((a, c) => a + c, 0)).toBe(1000);
    const one = sketchHistogram(sketchOf([4, 4, 4]));
    expect(one.counts).toEqual([3]);
  });
});

describe("MSER truncation", () => {
  // Bar: a level-10 series with an initial bias of 20·e^(−t/40) (bias below 0.1 from t ≈ 212)
  // plus unit noise, 2000 values: MSER-5 truncates between 80 and 600 values and says reliable.
  it("drops a known initial transient", () => {
    const r = rng(11);
    const values = Array.from({ length: 2000 }, (_, t) => 10 + 20 * Math.exp(-t / 40) + normal(r));
    const result = mser(values);
    expect(result?.reliable).toBe(true);
    expect(result?.truncate).toBeGreaterThanOrEqual(80);
    expect(result?.truncate).toBeLessThanOrEqual(600);
  });

  it("flags a series still drifting at the end as unreliable", () => {
    const values = Array.from({ length: 200 }, (_, t) => (t < 150 ? 0 : t));
    expect(mser(values)?.reliable).toBe(false);
    expect(mser([1, 2, 3])).toBeNull();
  });
});

describe("batch means", () => {
  it("needs at least ten values and reports lag-1 correlation", () => {
    expect(batchMeans([1, 2, 3])).toBeNull();
    const trend = batchMeans(Array.from({ length: 400 }, (_, i) => i));
    expect(trend?.batches).toBe(20);
    expect(trend?.verdict).toBe("correlated");
  });
});

describe("engine observations", () => {
  const project = loadSample("production-line").project;
  const planned = planRun(project);
  if (!planned.ok) throw new Error("sample must plan");
  const { engineModel, settings } = planned.plan;
  const options = { seed: 3, horizon: settings.horizon, warmup: settings.warmup };

  it("does not change any metric when observing", () => {
    const plain = runReplication(engineModel, options);
    const observed = runReplication(engineModel, {
      ...options,
      observe: { buckets: 40, tallies: true },
    });
    if (plain.status === "failed" || observed.status === "failed") throw new Error("failed");
    const { series, tallies, ...rest } = observed.result;
    expect(rest).toEqual(plain.result);
    expect(plain.trace).toEqual(observed.trace);
    // Dataset totals equal engine totals: the bucket average is the time-weighted mean, and each
    // sketch holds exactly the observations its SampleStat summarises.
    expect(series).toBeDefined();
    expect(tallies).toBeDefined();
    if (series === undefined || tallies === undefined) return;
    const mean = (xs: readonly number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;
    expect(Math.abs(mean(series.wip) - (rest.system.wip.mean ?? Number.NaN))).toBeLessThan(1e-9);
    for (const [id, o] of Object.entries(rest.objects)) {
      const s = series.objects[id as keyof typeof series.objects];
      if (s !== undefined && o.occupancy.mean !== null)
        expect(Math.abs(mean(s) - o.occupancy.mean)).toBeLessThan(1e-9);
      const sketch = tallies.timeInObject[id as keyof typeof tallies.timeInObject];
      expect(sketch?.count ?? null).toBe(o.timeInObject?.count ?? null);
      if (sketch && o.timeInObject)
        expect(sketch.sum / sketch.count).toBeCloseTo(o.timeInObject.mean, 6);
    }
    for (const [id, t] of Object.entries(rest.entityTypes)) {
      expect(tallies.cycleTime[id as keyof typeof tallies.cycleTime]?.count ?? 0).toBe(t.completed);
    }
    expect(tallies.queueWait?.count ?? null).toBe(rest.system.queueWait?.count ?? null);
  });
});
