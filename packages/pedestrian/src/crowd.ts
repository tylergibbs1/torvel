import { DetMath } from "@torvel/contracts";
import { closestOnSegment, type Segment } from "./geometry.ts";

/**
 * Social force parameters, as accelerations (force per unit mass).
 *
 * Driving term (v0·e − v)/τ and the exponential repulsion A·exp((r_ij − d_ij)/B)
 * follow Helbing and Molnár (1995) in the circular form of Helbing, Farkas and
 * Vicsek (2000), with the body-compression term k·(r_ij − d_ij) on contact.
 * The anisotropy w(φ) = λ + (1 − λ)(1 + cos φ)/2 weights walkers ahead more
 * than those behind (Helbing and Johansson 2009). Values are calibrated in
 * docs/movement-models.md against Weidmann's speed–density relation.
 */
export interface SocialForce {
  /** Relaxation time τ, s. */
  readonly tau: number;
  /** Walker–walker repulsion strength A, m/s². */
  readonly a: number;
  /** Walker–walker repulsion range B, m. */
  readonly b: number;
  /** Anisotropy λ in [0, 1]: 1 is isotropic, 0 ignores walkers behind. */
  readonly lambda: number;
  /** Wall repulsion strength, m/s². */
  readonly wallA: number;
  /** Wall repulsion range, m. */
  readonly wallB: number;
  /** Body compression k/m on overlap, 1/s². */
  readonly k: number;
  /** Interactions beyond this centre distance are ignored, m. */
  readonly cutoff: number;
  /** Speed cap as a multiple of the walker's desired speed. */
  readonly maxSpeedFactor: number;
}

export const DEFAULT_SOCIAL_FORCE: SocialForce = {
  tau: 0.35,
  a: 2.5,
  b: 0.35,
  lambda: 0.2,
  wallA: 2,
  wallB: 0.05,
  k: 120,
  cutoff: 2,
  maxSpeedFactor: 1.3,
};

/** Where walkers live: a rectangle, optionally periodic in x (a closed loop for measurements). */
export interface Domain {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly periodicX: boolean;
}

/**
 * Walkers as columns (structure of arrays) and the social force step. Every
 * walker's acceleration is computed from positions at t before any walker
 * moves, and neighbours are visited in a fixed order (cell by cell, walkers in
 * a cell by slot), so a step is a pure function of the state: same seed, same
 * trajectories, on every runtime (no trig; exp is fdlibm via DetMath).
 */
export class Crowd {
  count = 0;
  id = new Int32Array(64);
  x = new Float64Array(64);
  y = new Float64Array(64);
  vx = new Float64Array(64);
  vy = new Float64Array(64);
  /** Desired direction, unit or zero. */
  ex = new Float64Array(64);
  ey = new Float64Array(64);
  /** Desired speed now (0 while waiting or in service). */
  speed = new Float64Array(64);
  /** The walker's preferred free walking speed. */
  freeSpeed = new Float64Array(64);
  radius = new Float64Array(64);
  private ax = new Float64Array(64);
  private ay = new Float64Array(64);

  private readonly cellW: number;
  private readonly cellH: number;
  private readonly nx: number;
  private readonly ny: number;
  private cellOf = new Int32Array(64);
  private readonly cellStart: Int32Array;
  private sorted = new Int32Array(64);
  private readonly wallCells: Int32Array[];
  private readonly wallStamp: Int32Array;
  private stamp = 0;
  private readonly q = new Float64Array(2);

  readonly params: SocialForce;
  readonly domain: Domain;
  private readonly walls: readonly Segment[];

  constructor(params: SocialForce, domain: Domain, walls: readonly Segment[]) {
    this.params = params;
    this.domain = domain;
    this.walls = walls;
    const width = domain.maxX - domain.minX;
    const height = domain.maxY - domain.minY;
    // Cells at least `cutoff` wide, so the 3×3 block around a walker holds every neighbour.
    this.nx = Math.max(1, Math.floor(width / params.cutoff));
    this.ny = Math.max(1, Math.floor(height / params.cutoff));
    if (domain.periodicX && this.nx < 3)
      throw new Error("a periodic domain must be at least three cutoffs long");
    this.cellW = width / this.nx;
    this.cellH = height / this.ny;
    this.cellStart = new Int32Array(this.nx * this.ny + 1);
    this.wallCells = Array.from({ length: this.nx * this.ny }, () => new Int32Array(0));
    this.wallStamp = new Int32Array(walls.length);
    this.indexWalls();
  }

  /** Adds a walker at rest; returns its slot. */
  add(id: number, x: number, y: number, freeSpeed: number, radius: number): number {
    if (this.count === this.x.length) this.grow();
    const i = this.count++;
    this.id[i] = id;
    this.x[i] = x;
    this.y[i] = y;
    this.vx[i] = 0;
    this.vy[i] = 0;
    this.ex[i] = 0;
    this.ey[i] = 0;
    this.speed[i] = 0;
    this.freeSpeed[i] = freeSpeed;
    this.radius[i] = radius;
    return i;
  }

  /** Removes slot `i` by moving the last walker into it; returns the moved walker's old slot. */
  remove(i: number): number {
    const last = --this.count;
    if (i !== last) {
      for (const c of [
        this.x,
        this.y,
        this.vx,
        this.vy,
        this.ex,
        this.ey,
        this.speed,
        this.freeSpeed,
        this.radius,
      ])
        c[i] = c[last] as number;
      this.id[i] = this.id[last] as number;
    }
    return last;
  }

  /** Advances every walker by `dt` seconds. */
  step(dt: number): void {
    this.bin();
    for (let i = 0; i < this.count; i++) this.accelerate(i);
    const { maxSpeedFactor } = this.params;
    for (let i = 0; i < this.count; i++) {
      let vx = (this.vx[i] as number) + (this.ax[i] as number) * dt;
      let vy = (this.vy[i] as number) + (this.ay[i] as number) * dt;
      const cap = maxSpeedFactor * (this.freeSpeed[i] as number);
      const v2 = vx * vx + vy * vy;
      if (v2 > cap * cap) {
        const f = cap / Math.sqrt(v2);
        vx *= f;
        vy *= f;
      }
      this.vx[i] = vx;
      this.vy[i] = vy;
      let x = (this.x[i] as number) + vx * dt;
      if (this.domain.periodicX) x = this.wrapX(x);
      this.x[i] = x;
      this.y[i] = (this.y[i] as number) + vy * dt;
    }
  }

  /** Social force on slot i from its goal, the walkers in the 3×3 cell block and nearby walls. */
  private accelerate(i: number): void {
    const p = this.params;
    const xi = this.x[i] as number;
    const yi = this.y[i] as number;
    const ri = this.radius[i] as number;
    const exi = this.ex[i] as number;
    const eyi = this.ey[i] as number;
    let ax = ((this.speed[i] as number) * exi - (this.vx[i] as number)) / p.tau;
    let ay = ((this.speed[i] as number) * eyi - (this.vy[i] as number)) / p.tau;
    const cut2 = p.cutoff * p.cutoff;
    const halfW = this.domain.periodicX ? (this.domain.maxX - this.domain.minX) / 2 : 0;
    const width = 2 * halfW;
    const c = this.cellOf[i] as number;
    const cx = c % this.nx;
    const cy = (c - cx) / this.nx;
    for (let oy = -1; oy <= 1; oy++) {
      const ny = cy + oy;
      if (ny < 0 || ny >= this.ny) continue;
      for (let ox = -1; ox <= 1; ox++) {
        let nxc = cx + ox;
        if (this.domain.periodicX) nxc = (nxc + this.nx) % this.nx;
        else if (nxc < 0 || nxc >= this.nx) continue;
        const cell = ny * this.nx + nxc;
        const end = this.cellStart[cell + 1] as number;
        for (let s = this.cellStart[cell] as number; s < end; s++) {
          const j = this.sorted[s] as number;
          if (j === i) continue;
          let dx = xi - (this.x[j] as number);
          if (width > 0) {
            if (dx > halfW) dx -= width;
            else if (dx < -halfW) dx += width;
          }
          const dy = yi - (this.y[j] as number);
          const d2 = dx * dx + dy * dy;
          if (d2 >= cut2 || d2 === 0) continue;
          const d = Math.sqrt(d2);
          const nx = dx / d;
          const ny2 = dy / d;
          const rij = ri + (this.radius[j] as number);
          const cosPhi = -(nx * exi + ny2 * eyi);
          const w = p.lambda + ((1 - p.lambda) * (1 + cosPhi)) / 2;
          let f = p.a * DetMath.exp((rij - d) / p.b) * w;
          if (d < rij) f += p.k * (rij - d);
          ax += f * nx;
          ay += f * ny2;
        }
      }
    }
    if (this.walls.length > 0) {
      this.stamp++;
      for (let oy = -1; oy <= 1; oy++) {
        const wy = cy + oy;
        if (wy < 0 || wy >= this.ny) continue;
        for (let ox = -1; ox <= 1; ox++) {
          let wx = cx + ox;
          if (this.domain.periodicX) wx = (wx + this.nx) % this.nx;
          else if (wx < 0 || wx >= this.nx) continue;
          for (const w of this.wallCells[wy * this.nx + wx] as Int32Array) {
            // A segment listed in several cells counts once.
            if (this.wallStamp[w] === this.stamp) continue;
            this.wallStamp[w] = this.stamp;
            const d2 = closestOnSegment(this.walls[w] as Segment, xi, yi, this.q);
            if (d2 >= cut2 || d2 === 0) continue;
            const d = Math.sqrt(d2);
            const nx = (xi - (this.q[0] as number)) / d;
            const ny2 = (yi - (this.q[1] as number)) / d;
            let f = p.wallA * DetMath.exp((ri - d) / p.wallB);
            if (d < ri) f += p.k * (ri - d);
            ax += f * nx;
            ay += f * ny2;
          }
        }
      }
    }
    this.ax[i] = ax;
    this.ay[i] = ay;
  }

  private cellIndex(x: number, y: number): number {
    let cx = Math.floor((x - this.domain.minX) / this.cellW);
    let cy = Math.floor((y - this.domain.minY) / this.cellH);
    if (cx < 0) cx = 0;
    else if (cx >= this.nx) cx = this.nx - 1;
    if (cy < 0) cy = 0;
    else if (cy >= this.ny) cy = this.ny - 1;
    return cy * this.nx + cx;
  }

  /** Counting sort of walkers into cells; within a cell, walkers keep slot order. */
  private bin(): void {
    const start = this.cellStart;
    start.fill(0);
    for (let i = 0; i < this.count; i++) {
      const c = this.cellIndex(this.x[i] as number, this.y[i] as number);
      this.cellOf[i] = c;
      start[c + 1] = (start[c + 1] as number) + 1;
    }
    for (let c = 1; c < start.length; c++)
      start[c] = (start[c] as number) + (start[c - 1] as number);
    const fill = start.slice(0, start.length - 1);
    for (let i = 0; i < this.count; i++) {
      const c = this.cellOf[i] as number;
      this.sorted[fill[c] as number] = i;
      fill[c] = (fill[c] as number) + 1;
    }
  }

  private indexWalls(): void {
    const lists: number[][] = Array.from({ length: this.nx * this.ny }, () => []);
    this.walls.forEach((s, w) => {
      const pad = this.params.cutoff;
      const x0 = Math.min(s.ax, s.bx) - pad;
      const x1 = Math.max(s.ax, s.bx) + pad;
      const y0 = Math.min(s.ay, s.by) - pad;
      const y1 = Math.max(s.ay, s.by) + pad;
      const c0 = this.cellIndex(x0, y0);
      const c1 = this.cellIndex(x1, y1);
      const cx0 = c0 % this.nx;
      const cy0 = (c0 - cx0) / this.nx;
      const cx1 = c1 % this.nx;
      const cy1 = (c1 - cx1) / this.nx;
      for (let cy = cy0; cy <= cy1; cy++)
        for (let cx = cx0; cx <= cx1; cx++) lists[cy * this.nx + cx]?.push(w);
    });
    lists.forEach((l, c) => {
      this.wallCells[c] = Int32Array.from(l);
    });
  }

  private wrapX(x: number): number {
    const { minX, maxX } = this.domain;
    const w = maxX - minX;
    if (x >= maxX) return x - w;
    if (x < minX) return x + w;
    return x;
  }

  private grow(): void {
    const n = this.x.length * 2;
    const f = (a: Float64Array) => {
      const b = new Float64Array(n);
      b.set(a);
      return b;
    };
    const g = (a: Int32Array) => {
      const b = new Int32Array(n);
      b.set(a);
      return b;
    };
    this.id = g(this.id);
    this.x = f(this.x);
    this.y = f(this.y);
    this.vx = f(this.vx);
    this.vy = f(this.vy);
    this.ex = f(this.ex);
    this.ey = f(this.ey);
    this.speed = f(this.speed);
    this.freeSpeed = f(this.freeSpeed);
    this.radius = f(this.radius);
    this.ax = f(this.ax);
    this.ay = f(this.ay);
    this.cellOf = g(this.cellOf);
    this.sorted = g(this.sorted);
  }
}
