import type { Crowd } from "./crowd.ts";
import type { Box } from "./geometry.ts";

export interface DensityResult {
  /** Cell edge, m. Cell (i, j) covers x in minX + [i, i+1)·cell, y likewise; row-major. */
  readonly cell: number;
  readonly nx: number;
  readonly ny: number;
  readonly minX: number;
  readonly minY: number;
  /** Time-averaged walkers per m² in each cell over the run, 3 decimals. */
  readonly meanPerM2: readonly number[];
  /** The highest walkers per m² any cell held at one step, where and when. */
  readonly peak: {
    readonly perM2: number;
    readonly atMs: number;
    readonly x: number;
    readonly y: number;
  };
}

/** Walkers per cell, summed every step: a time-averaged density map and its peak. */
export class DensityMap {
  private readonly nx: number;
  private readonly ny: number;
  private readonly sum: Float64Array;
  private readonly now: Int32Array;
  private samples = 0;
  private peakCount = 0;
  private peakMs = 0;
  private peakCell = 0;
  private readonly box: Box;
  private readonly cell: number;

  constructor(box: Box, cell: number) {
    this.box = box;
    this.cell = cell;
    this.nx = Math.max(1, Math.ceil((box.maxX - box.minX) / cell));
    this.ny = Math.max(1, Math.ceil((box.maxY - box.minY) / cell));
    this.sum = new Float64Array(this.nx * this.ny);
    this.now = new Int32Array(this.nx * this.ny);
  }

  add(c: Crowd, ms: number): void {
    this.now.fill(0);
    for (let i = 0; i < c.count; i++) {
      const cx = Math.floor(((c.x[i] as number) - this.box.minX) / this.cell);
      const cy = Math.floor(((c.y[i] as number) - this.box.minY) / this.cell);
      if (cx < 0 || cy < 0 || cx >= this.nx || cy >= this.ny) continue;
      const k = cy * this.nx + cx;
      const n = (this.now[k] as number) + 1;
      this.now[k] = n;
      if (n > this.peakCount) {
        this.peakCount = n;
        this.peakMs = ms;
        this.peakCell = k;
      }
    }
    for (let k = 0; k < this.sum.length; k++)
      this.sum[k] = (this.sum[k] as number) + (this.now[k] as number);
    this.samples++;
  }

  result(): DensityResult {
    const area = this.cell * this.cell;
    const per = this.samples === 0 ? 0 : 1 / (this.samples * area);
    const px = this.peakCell % this.nx;
    const py = (this.peakCell - px) / this.nx;
    return {
      cell: this.cell,
      nx: this.nx,
      ny: this.ny,
      minX: this.box.minX,
      minY: this.box.minY,
      meanPerM2: Array.from(this.sum, (s) => Math.round(s * per * 1000) / 1000),
      peak: {
        perM2: this.peakCount / area,
        atMs: this.peakMs,
        x: this.box.minX + (px + 0.5) * this.cell,
        y: this.box.minY + (py + 0.5) * this.cell,
      },
    };
  }
}
