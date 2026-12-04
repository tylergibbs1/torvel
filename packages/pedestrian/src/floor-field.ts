import { closestOnSegment, insidePolygon, type Point, type Segment } from "./geometry.ts";

const SQRT2 = Math.SQRT2;

/**
 * A static floor field (Burstedde et al. 2001; Kirchner and Schadschneider
 * 2002): the walking distance from every grid cell to a goal area around walls,
 * by Dijkstra on an 8-connected grid. Walkers head down its gradient, so they
 * go round walls and through doors instead of pressing into them. Ties in the
 * queue break by cell index, so the field is the same on every run.
 */
export class FloorField {
  private readonly dist: Float64Array;
  private readonly blocked: Uint8Array;
  readonly nx: number;
  readonly ny: number;
  readonly h: number;
  readonly minX: number;
  readonly minY: number;

  constructor(grid: Grid, goal: readonly Point[]) {
    this.nx = grid.nx;
    this.ny = grid.ny;
    this.h = grid.h;
    this.minX = grid.minX;
    this.minY = grid.minY;
    this.blocked = grid.blocked;
    this.dist = new Float64Array(this.nx * this.ny).fill(Number.POSITIVE_INFINITY);
    const heap = new MinHeap();
    for (let cy = 0; cy < this.ny; cy++) {
      for (let cx = 0; cx < this.nx; cx++) {
        const c = cy * this.nx + cx;
        const [x, y] = this.centre(c);
        if (insidePolygon(goal, x, y)) {
          this.dist[c] = 0;
          heap.push(0, c);
        }
      }
    }
    while (heap.size > 0) {
      const d = heap.topKey();
      const c = heap.pop();
      if (d > (this.dist[c] as number)) continue;
      const cx = c % this.nx;
      const cy = (c - cx) / this.nx;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (ox === 0 && oy === 0) continue;
          const x = cx + ox;
          const y = cy + oy;
          if (x < 0 || y < 0 || x >= this.nx || y >= this.ny) continue;
          const n = y * this.nx + x;
          if (this.blocked[n]) continue;
          // No corner cutting: a diagonal step needs both side cells open.
          if (
            ox !== 0 &&
            oy !== 0 &&
            (this.blocked[cy * this.nx + x] || this.blocked[y * this.nx + cx])
          )
            continue;
          const nd = d + (ox !== 0 && oy !== 0 ? SQRT2 : 1) * this.h;
          if (nd < (this.dist[n] as number)) {
            this.dist[n] = nd;
            heap.push(nd, n);
          }
        }
      }
    }
  }

  private centre(c: number): [number, number] {
    const cx = c % this.nx;
    const cy = (c - cx) / this.nx;
    return [this.minX + (cx + 0.5) * this.h, this.minY + (cy + 0.5) * this.h];
  }

  private at(cx: number, cy: number, fallback: number): number {
    if (cx < 0 || cy < 0 || cx >= this.nx || cy >= this.ny) return fallback + this.h;
    const d = this.dist[cy * this.nx + cx] as number;
    return d === Number.POSITIVE_INFINITY ? fallback + this.h : d;
  }

  /** Walking distance to the goal from (x, y); infinite where the goal cannot be reached. */
  distance(x: number, y: number): number {
    return this.dist[this.cellAt(x, y)] as number;
  }

  /**
   * The unit direction of steepest descent at (x, y), written into `out`; zero
   * inside the goal or where it cannot be reached. Central differences, with
   * walls and the edge read as one step further away.
   */
  direction(x: number, y: number, out: Float64Array): void {
    const c = this.cellAt(x, y);
    const d = this.dist[c] as number;
    out[0] = 0;
    out[1] = 0;
    if (d === 0) return;
    const cx = c % this.nx;
    const cy = (c - cx) / this.nx;
    if (d === Number.POSITIVE_INFINITY) {
      // Pressed against a wall (inside its clearance): head for the nearest open cell that leads on.
      this.escape(x, y, cx, cy, out);
      return;
    }
    let gx = this.at(cx + 1, cy, d) - this.at(cx - 1, cy, d);
    let gy = this.at(cx, cy + 1, d) - this.at(cx, cy - 1, d);
    // Diagonals sharpen the gradient where a straight difference is flat (a door edge).
    const dpp = this.at(cx + 1, cy + 1, d) - this.at(cx - 1, cy - 1, d);
    const dpm = this.at(cx + 1, cy - 1, d) - this.at(cx - 1, cy + 1, d);
    gx += (dpp + dpm) / 2;
    gy += (dpp - dpm) / 2;
    const n = Math.sqrt(gx * gx + gy * gy);
    if (n === 0) return;
    out[0] = -gx / n;
    out[1] = -gy / n;
  }

  /**
   * The nearest open cell that reaches the goal (ties: the closer to the goal), so a
   * walker squeezed into a wall's clearance steps back out on its own side.
   */
  private escape(x: number, y: number, cx: number, cy: number, out: Float64Array): void {
    let best = Number.POSITIVE_INFINITY;
    let bestDist = Number.POSITIVE_INFINITY;
    let bx = 0;
    let by = 0;
    for (let oy = -2; oy <= 2; oy++) {
      for (let ox = -2; ox <= 2; ox++) {
        const v = this.at(cx + ox, cy + oy, Number.POSITIVE_INFINITY);
        if (v === Number.POSITIVE_INFINITY) continue;
        const dx = this.minX + (cx + ox + 0.5) * this.h - x;
        const dy = this.minY + (cy + oy + 0.5) * this.h - y;
        const e = dx * dx + dy * dy;
        if (e < best || (e === best && v < bestDist)) {
          best = e;
          bestDist = v;
          bx = dx;
          by = dy;
        }
      }
    }
    const n = Math.sqrt(bx * bx + by * by);
    if (best === Number.POSITIVE_INFINITY || n === 0) return;
    out[0] = bx / n;
    out[1] = by / n;
  }

  private cellAt(x: number, y: number): number {
    let cx = Math.floor((x - this.minX) / this.h);
    let cy = Math.floor((y - this.minY) / this.h);
    if (cx < 0) cx = 0;
    else if (cx >= this.nx) cx = this.nx - 1;
    if (cy < 0) cy = 0;
    else if (cy >= this.ny) cy = this.ny - 1;
    return cy * this.nx + cx;
  }
}

/** The walkable grid shared by every floor field of a scenario. */
export interface Grid {
  readonly nx: number;
  readonly ny: number;
  readonly h: number;
  readonly minX: number;
  readonly minY: number;
  /** 1 where a cell centre is within `clearance` of a wall. */
  readonly blocked: Uint8Array;
}

export function walkableGrid(
  box: { minX: number; minY: number; maxX: number; maxY: number },
  h: number,
  walls: readonly Segment[],
  clearance: number,
): Grid {
  const nx = Math.max(1, Math.ceil((box.maxX - box.minX) / h));
  const ny = Math.max(1, Math.ceil((box.maxY - box.minY) / h));
  const blocked = new Uint8Array(nx * ny);
  const q = new Float64Array(2);
  const c2 = clearance * clearance;
  for (const s of walls) {
    const x0 = Math.max(0, Math.floor((Math.min(s.ax, s.bx) - clearance - box.minX) / h));
    const x1 = Math.min(nx - 1, Math.floor((Math.max(s.ax, s.bx) + clearance - box.minX) / h));
    const y0 = Math.max(0, Math.floor((Math.min(s.ay, s.by) - clearance - box.minY) / h));
    const y1 = Math.min(ny - 1, Math.floor((Math.max(s.ay, s.by) + clearance - box.minY) / h));
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const px = box.minX + (cx + 0.5) * h;
        const py = box.minY + (cy + 0.5) * h;
        if (closestOnSegment(s, px, py, q) < c2) blocked[cy * nx + cx] = 1;
      }
    }
  }
  return { nx, ny, h, minX: box.minX, minY: box.minY, blocked };
}

/** Binary min-heap of (key, cell); equal keys pop in cell order. */
class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size(): number {
    return this.keys.length;
  }
  topKey(): number {
    return this.keys[0] as number;
  }
  private less(i: number, j: number): boolean {
    const a = this.keys[i] as number;
    const b = this.keys[j] as number;
    return a < b || (a === b && (this.vals[i] as number) < (this.vals[j] as number));
  }
  private swap(i: number, j: number): void {
    [this.keys[i], this.keys[j]] = [this.keys[j] as number, this.keys[i] as number];
    [this.vals[i], this.vals[j]] = [this.vals[j] as number, this.vals[i] as number];
  }
  push(key: number, val: number): void {
    this.keys.push(key);
    this.vals.push(val);
    let i = this.keys.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(i, p)) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop(): number {
    const top = this.vals[0] as number;
    const lastK = this.keys.pop() as number;
    const lastV = this.vals.pop() as number;
    if (this.keys.length > 0) {
      this.keys[0] = lastK;
      this.vals[0] = lastV;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < this.keys.length && this.less(l, m)) m = l;
        if (r < this.keys.length && this.less(r, m)) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }
}
