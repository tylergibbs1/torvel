import type { Pcg32 } from "@torvel/engine";
import type { Environment, Graph } from "./schema.ts";

/** Where agents are and who their neighbours are. Agents are indices 0..n−1. */
export interface Space {
  /** Neighbours in a fixed order (cell order, index order or link order). */
  neighbors(agent: number): readonly number[];
  /** Grid: jump to a random empty cell. Continuous: a random position. */
  move(agent: number, rng: Pcg32): void;
  /** Grid: [column, row]. Continuous: [x, y]. Otherwise null. */
  position(agent: number): readonly [number, number] | null;
}

/** Uniform integer in [0, n). */
export const pick = (rng: Pcg32, n: number) => Math.floor(rng.nextOpen01() * n);

class Unplaced implements Space {
  neighbors(): readonly number[] {
    return [];
  }
  move(): void {}
  position(): null {
    return null;
  }
}

class Grid implements Space {
  private readonly cellOf: Int32Array;
  private readonly occupant: Int32Array;
  /** Empty cells, and each cell's slot in that list (−1 when occupied). */
  private readonly empty: Int32Array;
  private readonly slot: Int32Array;
  private emptyCount: number;
  private readonly offsets: readonly (readonly [number, number])[];

  private readonly e: Extract<Environment, { kind: "grid" }>;

  constructor(e: Extract<Environment, { kind: "grid" }>, agents: number, rng: Pcg32) {
    this.e = e;
    const cells = e.columns * e.rows;
    // Partial Fisher–Yates: the first `agents` cells of a shuffled order.
    const order = Int32Array.from({ length: cells }, (_, i) => i);
    for (let i = 0; i < agents; i++) {
      const j = i + pick(rng, cells - i);
      [order[i], order[j]] = [order[j] as number, order[i] as number];
    }
    this.cellOf = order.slice(0, agents);
    this.occupant = new Int32Array(cells).fill(-1);
    this.cellOf.forEach((cell, agent) => {
      this.occupant[cell] = agent;
    });
    this.empty = new Int32Array(cells);
    this.slot = new Int32Array(cells).fill(-1);
    this.emptyCount = 0;
    for (let c = 0; c < cells; c++) {
      if (this.occupant[c] === -1) {
        this.slot[c] = this.emptyCount;
        this.empty[this.emptyCount++] = c;
      }
    }
    const moore = e.neighborhood === "moore";
    this.offsets = [
      [-1, -1],
      [0, -1],
      [1, -1],
      [-1, 0],
      [1, 0],
      [-1, 1],
      [0, 1],
      [1, 1],
    ].filter(([dx, dy]) => moore || dx === 0 || dy === 0) as [number, number][];
  }

  neighbors(agent: number): readonly number[] {
    const { columns, rows, wrap } = this.e;
    const cell = this.cellOf[agent] as number;
    const [cx, cy] = [cell % columns, Math.floor(cell / columns)];
    const out: number[] = [];
    for (const [dx, dy] of this.offsets) {
      let [x, y] = [cx + dx, cy + dy];
      if (wrap) {
        x = (x + columns) % columns;
        y = (y + rows) % rows;
      } else if (x < 0 || y < 0 || x >= columns || y >= rows) continue;
      const other = this.occupant[y * columns + x] as number;
      if (other >= 0 && other !== agent) out.push(other);
    }
    return out;
  }

  move(agent: number, rng: Pcg32): void {
    if (this.emptyCount === 0) return;
    const k = pick(rng, this.emptyCount);
    const target = this.empty[k] as number;
    const from = this.cellOf[agent] as number;
    // The vacated cell takes the target's slot in the empty list.
    this.empty[k] = from;
    this.slot[from] = k;
    this.slot[target] = -1;
    this.occupant[from] = -1;
    this.occupant[target] = agent;
    this.cellOf[agent] = target;
  }

  position(agent: number): readonly [number, number] {
    const cell = this.cellOf[agent] as number;
    return [cell % this.e.columns, Math.floor(cell / this.e.columns)];
  }
}

class Plane implements Space {
  private readonly x: Float64Array;
  private readonly y: Float64Array;

  private readonly e: Extract<Environment, { kind: "continuous" }>;

  constructor(e: Extract<Environment, { kind: "continuous" }>, agents: number, rng: Pcg32) {
    this.e = e;
    this.x = new Float64Array(agents);
    this.y = new Float64Array(agents);
    for (let i = 0; i < agents; i++) this.place(i, rng);
  }

  private place(i: number, rng: Pcg32): void {
    this.x[i] = rng.nextOpen01() * this.e.width;
    this.y[i] = rng.nextOpen01() * this.e.height;
  }

  neighbors(agent: number): readonly number[] {
    const r2 = this.e.radius * this.e.radius;
    const [ax, ay] = [this.x[agent] as number, this.y[agent] as number];
    const out: number[] = [];
    for (let i = 0; i < this.x.length; i++) {
      if (i === agent) continue;
      const dx = (this.x[i] as number) - ax;
      const dy = (this.y[i] as number) - ay;
      if (dx * dx + dy * dy <= r2) out.push(i);
    }
    return out;
  }

  move(agent: number, rng: Pcg32): void {
    this.place(agent, rng);
  }

  position(agent: number): readonly [number, number] {
    return [this.x[agent] as number, this.y[agent] as number];
  }
}

class Network implements Space {
  private readonly links: readonly (readonly number[])[];
  constructor(links: readonly (readonly number[])[]) {
    this.links = links;
  }
  neighbors(agent: number): readonly number[] {
    return this.links[agent] ?? [];
  }
  move(): void {}
  position(): null {
    return null;
  }
}

class Complete implements Space {
  private readonly n: number;
  constructor(n: number) {
    this.n = n;
  }
  neighbors(agent: number): readonly number[] {
    const out: number[] = [];
    for (let i = 0; i < this.n; i++) if (i !== agent) out.push(i);
    return out;
  }
  move(): void {}
  position(): null {
    return null;
  }
}

/** Undirected links as sorted adjacency lists. */
function graphLinks(g: Exclude<Graph, { kind: "complete" }>, n: number, rng: Pcg32): number[][] {
  const adj = Array.from({ length: n }, () => new Set<number>());
  const link = (a: number, b: number) => {
    if (a === b || adj[a]?.has(b)) return false;
    adj[a]?.add(b);
    adj[b]?.add(a);
    return true;
  };
  switch (g.kind) {
    case "ring":
    case "smallWorld": {
      const half = Math.floor(g.degree / 2);
      const ring: [number, number][] = [];
      for (let i = 0; i < n; i++) for (let j = 1; j <= half; j++) ring.push([i, (i + j) % n]);
      for (const [a, b] of ring) link(a, b);
      if (g.kind === "smallWorld") {
        // Watts and Strogatz (Nature 393, 1998): rewire each lattice link's far end.
        for (const [a, b] of ring) {
          if (rng.nextOpen01() >= g.rewire) continue;
          const target = pick(rng, n);
          if (target === a || adj[a]?.has(target)) continue;
          adj[a]?.delete(b);
          adj[b]?.delete(a);
          link(a, target);
        }
      }
      break;
    }
    case "random": {
      // Erdős and Rényi (1959), G(n, p) with p = meanDegree/(n − 1).
      const p = n > 1 ? Math.min(1, g.meanDegree / (n - 1)) : 0;
      for (let a = 0; a < n; a++)
        for (let b = a + 1; b < n; b++) if (rng.nextOpen01() < p) link(a, b);
      break;
    }
    case "scaleFree": {
      // Barabási and Albert (Science 286, 1999): a complete core of links + 1 agents, then
      // each agent links to `links` distinct agents chosen in proportion to their degree.
      const core = Math.min(n, g.links + 1);
      const ends: number[] = [];
      for (let a = 0; a < core; a++) {
        for (let b = a + 1; b < core; b++) {
          link(a, b);
          ends.push(a, b);
        }
      }
      for (let a = core; a < n; a++) {
        const chosen = new Set<number>();
        while (chosen.size < Math.min(g.links, a))
          chosen.add(ends[pick(rng, ends.length)] as number);
        for (const b of chosen) {
          link(a, b);
          ends.push(a, b);
        }
      }
      break;
    }
  }
  return adj.map((s) => [...s].sort((a, b) => a - b));
}

/** Builds the environment, placing `agents` agents with the environment's own stream. */
export function buildSpace(e: Environment, agents: number, rng: Pcg32): Space {
  switch (e.kind) {
    case "none":
      return new Unplaced();
    case "grid":
      return new Grid(e, agents, rng);
    case "continuous":
      return new Plane(e, agents, rng);
    case "network":
      return e.graph.kind === "complete"
        ? new Complete(agents)
        : new Network(graphLinks(e.graph, agents, rng));
  }
}
