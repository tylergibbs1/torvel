import type { Point } from "@torvel/contracts";
import {
  type EdgeSpeed,
  gap,
  micrometres,
  type Piece,
  type RouteGraph,
  type Spot,
} from "./graph.ts";

export interface RoutePoint extends Point {
  readonly level: string;
}

export interface Route {
  /** From `a`'s centre through the network's corners to `b`'s centre. */
  readonly points: readonly RoutePoint[];
  readonly pieces: readonly Piece[];
  readonly metres: number;
}

const MOVER: EdgeSpeed = { kind: "mover" };

/** [micrometres, hops, rank, vertex]: the order the search settles vertices in. */
type Key = readonly [number, number, number, number];
const less = (a: Key, b: Key) =>
  a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2];

class Heap {
  private readonly items: Key[] = [];
  push(k: Key) {
    const h = this.items;
    h.push(k);
    for (let i = h.length - 1; i > 0; ) {
      const p = (i - 1) >> 1;
      if (!less(h[i] as Key, h[p] as Key)) break;
      [h[i], h[p]] = [h[p] as Key, h[i] as Key];
      i = p;
    }
  }
  pop(): Key | undefined {
    const h = this.items;
    const top = h[0];
    const last = h.pop();
    if (h.length > 0 && last) {
      h[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < h.length && less(h[l] as Key, h[m] as Key)) m = l;
        if (r < h.length && less(h[r] as Key, h[m] as Key)) m = r;
        if (m === i) break;
        [h[i], h[m]] = [h[m] as Key, h[i] as Key];
        i = m;
      }
    }
    return top;
  }
}

/**
 * The shortest route from `a`'s centre to `b`'s along the graph, entering and leaving it at
 * any vertex inside the objects' floor boxes, or null when the graph does not join them.
 * Ties: routes compare by length in whole micrometres, then by fewer pieces, then by the
 * vertex ranks they pass, read from `a` (the first place two routes differ, the one going to
 * the lower-ranked vertex wins: lower level, then smaller x, then smaller y).
 */
export function shortestRoute(g: RouteGraph, a: Spot, b: Spot): Route | null {
  const starts = g.entries(a);
  const ends = g.entries(b);
  if (starts.length === 0 || ends.length === 0) return null;
  const n = g.vertices.length;
  // Cost of going from each vertex to b's centre, found backwards from b.
  const um = new Array<number>(n).fill(Number.POSITIVE_INFINITY);
  const hops = new Array<number>(n).fill(Number.POSITIVE_INFINITY);
  const finish = new Map<number, number>();
  const heap = new Heap();
  const better = (v: number, cu: number, ch: number) =>
    cu < (um[v] as number) || (cu === um[v] && ch < (hops[v] as number));
  for (const e of ends) {
    const cu = micrometres(e.metres);
    finish.set(e.node, cu);
    if (better(e.node, cu, 1)) {
      um[e.node] = cu;
      hops[e.node] = 1;
      heap.push([cu, 1, g.rank[e.node] as number, e.node]);
    }
  }
  const done = new Array<boolean>(n).fill(false);
  for (let k = heap.pop(); k; k = heap.pop()) {
    const v = k[3];
    if (done[v]) continue;
    done[v] = true;
    for (const e of g.into[v] ?? []) {
      const cu = (um[v] as number) + e.um;
      const ch = (hops[v] as number) + 1;
      if (better(e.from, cu, ch)) {
        um[e.from] = cu;
        hops[e.from] = ch;
        heap.push([cu, ch, g.rank[e.from] as number, e.from]);
      }
    }
  }
  let best: Key | null = null;
  let entry = 0;
  for (const s of starts) {
    if (!Number.isFinite(um[s.node])) continue;
    const key: Key = [
      micrometres(s.metres) + (um[s.node] as number),
      (hops[s.node] as number) + 1,
      g.rank[s.node] as number,
      s.node,
    ];
    if (best === null || less(key, best)) {
      best = key;
      entry = s.metres;
    }
  }
  if (best === null) return null;
  // Walk forwards, at each vertex taking the cheapest way on, lowest rank first.
  let v = best[3];
  const points: RoutePoint[] = [{ x: a.x, y: a.y, level: a.level }, g.vertices[v] as RoutePoint];
  const pieces: Piece[] = [{ metres: entry, speed: MOVER }];
  for (;;) {
    if (finish.get(v) === um[v] && hops[v] === 1) break;
    let next: { to: number; metres: number; speed: EdgeSpeed } | null = null;
    for (const e of g.out[v] ?? []) {
      if ((um[e.to] as number) + e.um !== um[v] || (hops[e.to] as number) + 1 !== hops[v]) continue;
      if (next === null || (g.rank[e.to] as number) < (g.rank[next.to] as number)) next = e;
    }
    if (next === null) break;
    v = next.to;
    points.push(g.vertices[v] as RoutePoint);
    pieces.push({ metres: next.metres, speed: next.speed });
  }
  const last = g.vertices[v] as RoutePoint;
  points.push({ x: b.x, y: b.y, level: b.level });
  pieces.push({ metres: gap(last, b), speed: MOVER });
  let metres = 0;
  for (const p of pieces) metres += p.metres;
  return { points, pieces, metres };
}

/** The straight line between two centres. */
export function straightRoute(a: Spot, b: Spot): Route {
  const metres = gap(a, b);
  return {
    points: [
      { x: a.x, y: a.y, level: a.level },
      { x: b.x, y: b.y, level: b.level },
    ],
    pieces: [{ metres, speed: MOVER }],
    metres: 0 + metres,
  };
}

/** Seconds a mover at `moverMps` takes over the pieces; null when every piece is at its speed. */
export function cappedSeconds(pieces: readonly Piece[], moverMps: number): number | null {
  if (
    pieces.every(
      (p) => p.speed.kind === "mover" || (p.speed.kind === "cap" && p.speed.mps >= moverMps),
    )
  )
    return null;
  let seconds = 0;
  for (const p of pieces) {
    const v =
      p.speed.kind === "mover"
        ? moverMps
        : p.speed.kind === "cap"
          ? Math.min(moverMps, p.speed.mps)
          : p.speed.mps;
    seconds += p.metres / v;
  }
  return seconds;
}
