import { SKETCH_RELATIVE_ACCURACY, type Sketch, sketchValue } from "@torvel/contracts";

/**
 * Reading relative-accuracy sketches (DDSketch, Masson, Rim and Lee 2019). A quantile read here
 * is within the sketch's relative accuracy of the exact sample value of the same rank,
 * x_(floor(p (n − 1))) of the n sorted observations, which is the bound the tests check.
 */

/** Merges sketches of the same quantity (e.g. one per replication) into one. */
export function mergeSketches(sketches: readonly Sketch[]): Sketch | null {
  const [first, ...rest] = sketches;
  if (first === undefined) return null;
  const bins = new Map<number, number>(pairs(first));
  let { count, sum, min, max, zeroCount } = first;
  for (const s of rest) {
    count += s.count;
    sum += s.sum;
    min = Math.min(min, s.min);
    max = Math.max(max, s.max);
    zeroCount += s.zeroCount;
    for (const [i, c] of pairs(s)) bins.set(i, (bins.get(i) ?? 0) + c);
  }
  const sorted = [...bins.entries()].sort((a, b) => a[0] - b[0]);
  return {
    relativeAccuracy: SKETCH_RELATIVE_ACCURACY,
    count,
    sum,
    min,
    max,
    zeroCount,
    indexes: sorted.map(([i]) => i),
    counts: sorted.map(([, c]) => c),
  };
}

/** `[bin index, count]` pairs of a sketch, ascending by index. */
function pairs(s: Sketch): [number, number][] {
  return s.indexes.map((index, k) => [index, s.counts[k] as number]);
}

/** The p-quantile (0 ≤ p ≤ 1): within the relative accuracy of x_(floor(p (n − 1))). */
export function sketchQuantile(sketch: Sketch, p: number): number {
  const rank = Math.floor(p * (sketch.count - 1));
  if (rank < sketch.zeroCount) return 0;
  let seen = sketch.zeroCount;
  for (const [index, count] of pairs(sketch)) {
    seen += count;
    if (rank < seen) return Math.min(sketch.max, Math.max(sketch.min, sketchValue(index)));
  }
  return sketch.max;
}

export interface Histogram {
  readonly edges: number[];
  readonly counts: number[];
}

/**
 * Equal-width histogram over [min, max] with `bins` bins. Each sketch bin's count goes to the
 * histogram bin holding its reported value, so a count may sit one bin off when the bin edge
 * falls within the relative accuracy of an observation.
 */
export function sketchHistogram(sketch: Sketch, bins = 20): Histogram {
  const { min, max } = sketch;
  const width = max > min ? (max - min) / bins : 1;
  const n = max > min ? bins : 1;
  const edges = Array.from({ length: n + 1 }, (_, i) => (i === n ? max : min + i * width));
  if (max <= min) edges[1] = min + width;
  const counts = new Array<number>(n).fill(0);
  const place = (value: number, count: number) => {
    const i = Math.min(n - 1, Math.max(0, Math.floor((value - min) / width)));
    counts[i] = (counts[i] ?? 0) + count;
  };
  if (sketch.zeroCount > 0) place(0, sketch.zeroCount);
  for (const [index, count] of pairs(sketch)) {
    place(Math.min(max, Math.max(min, sketchValue(index))), count);
  }
  return { edges, counts };
}
