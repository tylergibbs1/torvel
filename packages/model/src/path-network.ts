import { type Point, polylineLength } from "@torvel/contracts";
import { type FloorBox, floorBox, inBox } from "./floor.ts";

/** Where a walk starts or ends: an object's centre and the floor box it covers. */
export interface Spot extends Point {
  readonly box: FloorBox;
}

/** A placed object as a `Spot`. */
export const spotOf = (p: Parameters<typeof floorBox>[0]): Spot => ({
  x: p.x,
  y: p.y,
  box: floorBox(p),
});

/** Path corners closer than this (1 mm) are one junction. */
const JOIN_M = 0.001;

const key = (p: Point) => `${Math.round(p.x / JOIN_M)},${Math.round(p.y / JOIN_M)}`;
const gap = (a: Point, b: Point) => polylineLength([a, b]);

/**
 * The drawn layout paths as one walkable network: every corner is a node and
 * corners within 1 mm are the same junction. A placed object joins the network
 * at every corner inside its floor box, walking straight from its centre.
 */
export class PathNetwork {
  private readonly points: Point[] = [];
  private readonly index = new Map<string, number>();
  private readonly edges: { to: number; metres: number }[][] = [];

  constructor(paths: readonly { readonly points: readonly Point[] }[]) {
    for (const path of paths) {
      let prev: number | null = null;
      for (const p of path.points) {
        const n = this.node(p);
        if (prev !== null && prev !== n) {
          const metres = gap(this.points[prev] as Point, this.points[n] as Point);
          this.edges[prev]?.push({ to: n, metres });
          this.edges[n]?.push({ to: prev, metres });
        }
        prev = n;
      }
    }
  }

  private node(p: Point): number {
    const k = key(p);
    const known = this.index.get(k);
    if (known !== undefined) return known;
    const n = this.points.length;
    this.points.push({ x: p.x, y: p.y });
    this.edges.push([]);
    this.index.set(k, n);
    return n;
  }

  /** Corners inside the object's floor box, with the straight walk from its centre. */
  private entries(at: Spot): { node: number; metres: number }[] {
    return this.points.flatMap((p, node) =>
      inBox(at.box, p) ? [{ node, metres: gap(at, p) }] : [],
    );
  }

  /** The length of `route(a, b)`, metres. */
  walk(a: Spot, b: Spot): number {
    return polylineLength(this.route(a, b));
  }

  /**
   * The shortest way from `a`'s centre to `b`'s along the paths, as the points
   * walked through, or the straight line when the network does not join them.
   */
  route(a: Spot, b: Spot): Point[] {
    const straight = [
      { x: a.x, y: a.y },
      { x: b.x, y: b.y },
    ];
    const starts = this.entries(a);
    const ends = this.entries(b);
    if (starts.length === 0 || ends.length === 0) return straight;
    const dist = this.points.map(() => Number.POSITIVE_INFINITY);
    const prev = this.points.map(() => -1);
    for (const s of starts) dist[s.node] = Math.min(dist[s.node] ?? Infinity, s.metres);
    const done = this.points.map(() => false);
    for (;;) {
      let u = -1;
      for (let i = 0; i < dist.length; i++)
        if (
          !done[i] &&
          (dist[i] ?? Infinity) < Infinity &&
          (u < 0 || (dist[i] ?? 0) < (dist[u] ?? 0))
        )
          u = i;
      if (u < 0) break;
      done[u] = true;
      for (const e of this.edges[u] ?? []) {
        const via = (dist[u] ?? 0) + e.metres;
        if (via < (dist[e.to] ?? Infinity)) {
          dist[e.to] = via;
          prev[e.to] = u;
        }
      }
    }
    let last = -1;
    let best = Number.POSITIVE_INFINITY;
    for (const e of ends) {
      const total = (dist[e.node] ?? Infinity) + e.metres;
      if (total < best) {
        best = total;
        last = e.node;
      }
    }
    if (last < 0) return straight;
    const corners: Point[] = [];
    for (let n = last; n >= 0; n = prev[n] ?? -1) corners.push(this.points[n] as Point);
    return [straight[0] as Point, ...corners.reverse(), straight[1] as Point];
  }
}
