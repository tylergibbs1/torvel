import { GROUND_LEVEL, type Point, type SpaceMarkup } from "@torvel/contracts";
import { type Edge, gap, micrometres, type RouteGraph, type Spot, type Vertex } from "./graph.ts";
import { blocks, noGoArea, type Obstacle, wallPiece, within } from "./obstacles.ts";
import { type Route, shortestRoute, straightRoute } from "./route.ts";

/** How far a free-space walk keeps from a wall's face or a no-go area's edge. */
const CLEARANCE_M = 0.25;

const MOVER = { kind: "mover" } as const;

/**
 * Walls and no-go areas of one level, as free-space walks see them. Each is grown by the
 * clearance (a wall piece by half its thickness more), square to its sides, into a polygon the
 * walk may run along but not enter. The shortest walk round polygons bends only at their
 * corners, so the corners outside every other polygon, joined wherever the straight line
 * between them is clear, make a graph on which the shortest route is the exact shortest walk.
 * Walks route on it with the same rules, and the same tie-breaking, as networks.
 */
export class FreeSpace implements RouteGraph {
  readonly vertices: Vertex[] = [];
  readonly out: Edge[][] = [];
  readonly into: Edge[][] = [];
  readonly rank: number[] = [];
  private readonly obstacles: Obstacle[] = [];

  private readonly level: string;

  constructor(markup: Pick<SpaceMarkup, "walls" | "areas">, level: string) {
    this.level = level;
    const here = (l: string | undefined) => (l ?? GROUND_LEVEL) === level;
    for (const w of markup.walls) {
      if (!here(w.level)) continue;
      for (let i = 1; i < w.points.length; i++)
        this.obstacles.push(
          wallPiece(w.points[i - 1] as Point, w.points[i] as Point, w.thickness / 2 + CLEARANCE_M),
        );
    }
    for (const a of markup.areas)
      if (here(a.level) && a.rule.kind === "noGo")
        this.obstacles.push(noGoArea(a.polygon, CLEARANCE_M));
    const open = this.obstacles
      .flatMap((o) => o.outline)
      .filter((c) => !this.obstacles.some((o) => within(c, o)))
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
    return this.obstacles.length === 0;
  }

  blocked(p: Point, q: Point): boolean {
    return this.obstacles.some((o) => blocks(o, p, q));
  }

  /** Corners `at` can walk to in a straight line. */
  entries(at: Spot): { node: number; metres: number }[] {
    return this.vertices.flatMap((v, node) =>
      this.blocked(at, v) ? [] : [{ node, metres: gap(at, v) }],
    );
  }

  /**
   * The shortest walk from `a` to `b` on this floor that enters no grown wall or no-go area:
   * the straight line when nothing is in the way, or when there is no way round.
   */
  route(a: Spot, b: Spot): Route {
    if (a.level !== this.level || this.empty || !this.blocked(a, b)) return straightRoute(a, b);
    return shortestRoute(this, a, b) ?? straightRoute(a, b);
  }
}
