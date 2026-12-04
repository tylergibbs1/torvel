import { SKETCH_RELATIVE_ACCURACY, type Sketch, sketchIndex } from "@torvel/contracts";

/** Records non-negative observations into a relative-accuracy sketch (see `Sketch`). */
export class SketchRecorder {
  private readonly bins = new Map<number, number>();
  private zeros = 0;
  private n = 0;
  private sum = 0;
  private lo = Number.POSITIVE_INFINITY;
  private hi = Number.NEGATIVE_INFINITY;

  add(x: number): void {
    this.n++;
    this.sum += x;
    if (x < this.lo) this.lo = x;
    if (x > this.hi) this.hi = x;
    if (x <= 0) {
      this.zeros++;
      return;
    }
    const i = sketchIndex(x);
    this.bins.set(i, (this.bins.get(i) ?? 0) + 1);
  }

  reset(): void {
    this.bins.clear();
    this.zeros = 0;
    this.n = 0;
    this.sum = 0;
    this.lo = Number.POSITIVE_INFINITY;
    this.hi = Number.NEGATIVE_INFINITY;
  }

  /** The sketch, or null when nothing was observed. */
  sketch(): Sketch | null {
    if (this.n === 0) return null;
    const bins = [...this.bins.entries()].sort((a, b) => a[0] - b[0]);
    return {
      relativeAccuracy: SKETCH_RELATIVE_ACCURACY,
      count: this.n,
      sum: this.sum,
      min: Math.max(0, this.lo),
      max: Math.max(0, this.hi),
      zeroCount: this.zeros,
      indexes: bins.map(([i]) => i),
      counts: bins.map(([, c]) => c),
    };
  }
}
