import { GROUND_LEVEL, type Point, type SpaceMarkup } from "@torvel/contracts";
import { crosses, inPolygon, intersects } from "./geometry.ts";
import { type Edge, gap, micrometres, type RouteGraph, type Spot, type Vertex } from "./graph.ts";
import { type Route, shortestRoute, straightRoute } from "./route.ts";

/** How far a free-space walk keeps from an obstacle's corner, beyond a wall's half thickness. */
export const CLEARANCE_M = 0.25;

const MOVER = { kind: "mover" } as const;

/**
 * Walls and no-go areas of one level, as free-space walks see them: lines they may not cross,
 * and the corners they may turn at, `CLEARANCE_M` clear of each obstacle corner on the
 * diagonals. The corners and the straight lines between them that are clear make a graph that
 * walks route on with the same rules, and the same tie-breaking, as networks.
 */
export class FreeSpace implements RouteGraph {
  readonly vertices: Vertex[] = [];
  readonly out: Edge[][] = [];
  readonly into: Edge[][] = [];
  readonly rank: number[] = [];
  private readonly lines: [Point, Point][] = [];
  private readonly closed: (readonly Point[])[] = [];

  private readonly level: string;

  constructor(markup: Pick<SpaceMarkup, "walls" | "areas">, level: string) {
    this.level = level;
    const here = (l: string | undefined) => (l ?? GROUND_LEVEL) === level;
    const corners: Point[] = [];
    const around = (c: Point, o: number) =>
      [-1, 1].flatMap((sx) => [-1, 1].map((sy) => ({ x: c.x + sx * o, y: c.y + sy * o })));
    for (const w of markup.walls) {
      if (!here(w.level)) continue;
      w.points.forEach((p, i) => {
        const next = w.points[i + 1];
        if (next) this.lines.push([p, next]);
        corners.push(...around(p, w.thickness / 2 + CLEARANCE_M));
      });
    }
    for (const a of markup.areas) {
      if (!here(a.level) || a.rule.kind !== "noGo") continue;
      this.closed.push(a.polygon);
      for (const p of a.polygon) corners.push(...around(p, CLEARANCE_M));
    }
    const open = corners
      .filter((c) => !this.closed.some((poly) => inPolygon(c, poly)))
      .sort((p, q) => p.x - q.x || p.y - q.y)
      .filter((c, i, all) => i === 0 || c.x !== all[i - 1]?.x || c.y !== all[i - 1]?.y);
    for (const c of open) {
      this.rank.push(this.vertices.length);
      this.vertices.push({ x: c.x, y: c.y, level });
      this.out.push([]);
      this.into.push([]);
    }
    for (let i = 0; i < open.length; i++)
      for (let j = i + 1; j < open.length; j++) {
        const a = open[i] as Point;
        const b = open[j] as Point;
        if (this.blocked(a, b)) continue;
        const metres = gap(a, b);
        const um = micrometres(metres);
        const ab = { from: i, to: j, metres, um, speed: MOVER };
        const ba = { from: j, to: i, metres, um, speed: MOVER };
        this.out[i]?.push(ab);
        this.into[j]?.push(ab);
        this.out[j]?.push(ba);
        this.into[i]?.push(ba);
      }
  }

  get empty(): boolean {
    return this.lines.length === 0 && this.closed.length === 0;
  }

  blocked(p: Point, q: Point): boolean {
    return (
      this.lines.some(([c, d]) => intersects(p, q, c, d)) ||
      this.closed.some((poly) => crosses(p, q, poly))
    );
  }

  /** Corners `at` can walk to in a straight line. */
  entries(at: Spot): { node: number; metres: number }[] {
    return this.vertices.flatMap((v, node) =>
      this.blocked(at, v) ? [] : [{ node, metres: gap(at, v) }],
    );
  }

  /**
   * The shortest walk from `a` to `b` on this floor that crosses no wall and enters no no-go
   * area: the straight line when nothing is in the way, or when there is no way round.
   */
  route(a: Spot, b: Spot): Route {
    if (a.level !== this.level || this.empty || !this.blocked(a, b)) return straightRoute(a, b);
    return shortestRoute(this, a, b) ?? straightRoute(a, b);
  }
}
