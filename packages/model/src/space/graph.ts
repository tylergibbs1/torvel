import {
  GROUND_LEVEL,
  METRES_PER_SECOND_PER_SPEED_UNIT,
  type Network,
  type Point,
  type Segment,
  type SpaceMarkup,
  type Speed,
  segmentCorners,
} from "@torvel/contracts";
import { type FloorBox, inBox } from "./floor.ts";
import { crosses, inPolygon } from "./geometry.ts";

/** How fast a mover goes along an edge: its own speed, capped, or a lift's fixed speed. */
export type EdgeSpeed =
  | { readonly kind: "mover" }
  | { readonly kind: "cap"; readonly mps: number }
  | { readonly kind: "fixed"; readonly mps: number };

/** One straight piece of a route and how fast a mover may take it. */
export interface Piece {
  readonly metres: number;
  readonly speed: EdgeSpeed;
}

export interface Vertex extends Point {
  readonly level: string;
}

export interface Edge extends Piece {
  readonly from: number;
  readonly to: number;
  /** `metres` in whole micrometres: routes compare these, so equal drawings tie exactly. */
  readonly um: number;
}

/** Where a route starts or ends: an object's centre, its level and the floor box it covers. */
export interface Spot extends Point {
  readonly level: string;
  readonly box: FloorBox;
}

/** What routes are searched on: a layout's networks, or the clear corners of a floor. */
export interface RouteGraph {
  readonly vertices: readonly Vertex[];
  readonly out: readonly (readonly Edge[])[];
  readonly into: readonly (readonly Edge[])[];
  /** Tie-break order of each vertex: lower level, then smaller x, then smaller y first. */
  readonly rank: readonly number[];
  /** Vertices a route may start or end at for `at`, with the straight walk to each. */
  entries(at: Spot): { node: number; metres: number }[];
}

/** Corners whose coordinates round to the same millimetre are one junction. */
const JOIN_M = 0.001;

export const mps = (s: Speed) => s.value * METRES_PER_SECOND_PER_SPEED_UNIT[s.unit];
export const micrometres = (metres: number) => Math.round(metres * 1e6);

/** Straight distance on one floor; sqrt is exactly rounded on every runtime, Math.hypot is not. */
export const gap = (a: Point, b: Point) =>
  Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y));

type Markup = Pick<SpaceMarkup, "levels" | "areas">;

/** What the levels and areas of a layout do to network pieces. */
class Rules {
  private readonly elevation: ReadonlyMap<string, number>;
  private readonly noGo: SpaceMarkup["areas"][number][];
  private readonly limits: { area: SpaceMarkup["areas"][number]; mps: number }[];

  constructor(markup: Markup) {
    this.elevation = new Map([
      [GROUND_LEVEL, 0],
      ...markup.levels.map((l) => [l.id as string, l.elevation] as const),
    ]);
    this.noGo = markup.areas.filter((a) => a.rule.kind === "noGo");
    this.limits = markup.areas.flatMap((a) =>
      a.rule.kind === "speedLimit" ? [{ area: a, mps: mps(a.rule.speed) }] : [],
    );
  }

  z(level: string): number {
    return this.elevation.get(level) ?? 0;
  }

  /** The piece enters a no-go area on either of its levels. */
  closed(a: Vertex, b: Vertex): boolean {
    return this.noGo.some(
      (area) =>
        ((area.level ?? GROUND_LEVEL) === a.level || (area.level ?? GROUND_LEVEL) === b.level) &&
        crosses(a, b, area.polygon),
    );
  }

  speed(segment: Segment, a: Vertex, b: Vertex): EdgeSpeed {
    if (segment.kind === "lift") return { kind: "fixed", mps: mps(segment.speed) };
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const caps = [
      ...(segment.speedLimit ? [mps(segment.speedLimit)] : []),
      ...this.limits
        .filter(
          (l) => (l.area.level ?? GROUND_LEVEL) === a.level && inPolygon(middle, l.area.polygon),
        )
        .map((l) => l.mps),
    ];
    return caps.length === 0 ? { kind: "mover" } : { kind: "cap", mps: Math.min(...caps) };
  }

  /**
   * A segment's corners with their levels, and the length of the piece between corner points
   * `a` and `b`: flat on one level; a ramp climbs evenly along its length (its middle corners
   * belong to its `from` level); a lift's one piece is as long as the straight line in 3D.
   */
  shape(network: Pick<Network, "nodes">, segment: Segment) {
    const corners = segmentCorners(network, segment) ?? [];
    const level = (id: string) => network.nodes.find((n) => n.id === id)?.level ?? GROUND_LEVEL;
    const fromLevel = level(segment.from);
    const toLevel = level(segment.to);
    const rise = this.z(toLevel) - this.z(fromLevel);
    let flat = 0;
    for (let i = 1; i < corners.length; i++)
      flat += gap(corners[i - 1] as Point, corners[i] as Point);
    return {
      corners: corners.map(
        (p, i): Vertex => ({
          x: p.x,
          y: p.y,
          level: i === corners.length - 1 ? toLevel : fromLevel,
        }),
      ),
      metres(a: Point, b: Point): number {
        const run = gap(a, b);
        const climb = rise === 0 ? 0 : flat === 0 ? rise : (rise * run) / flat;
        return climb === 0 ? run : Math.sqrt(run * run + climb * climb);
      },
    };
  }
}

/**
 * The pieces of one segment in drawing order, from its own corners: what a Move To that
 * follows the segment travels, whatever it joins on the way.
 */
export function segmentPieces(markup: Markup, network: Network, segment: Segment): Piece[] {
  const rules = new Rules(markup);
  const { corners, metres } = rules.shape(network, segment);
  return corners.slice(1).map((b, i) => {
    const a = corners[i] as Vertex;
    return { metres: metres(a, b), speed: rules.speed(segment, a, b) };
  });
}

/**
 * The routing graph of a layout's networks. Every corner of every segment is a vertex, and
 * corners on one level that round to the same millimetre are one junction (at the first
 * such corner drawn), so networks join where they are drawn to meet. `rank` orders vertices
 * by level elevation, then x, then y: what breaks ties between equal routes. Pieces that enter
 * a no-go area are left out; a piece whose middle lies in a speed-limit area takes its limit.
 */
export class RoutingGraph implements RouteGraph {
  readonly vertices: Vertex[] = [];
  readonly out: Edge[][] = [];
  readonly into: Edge[][] = [];
  readonly rank: number[];
  private readonly index = new Map<string, number>();

  constructor(markup: Pick<SpaceMarkup, "levels" | "networks" | "areas">) {
    const rules = new Rules(markup);
    for (const network of markup.networks) {
      for (const segment of network.segments) {
        const { corners, metres } = rules.shape(network, segment);
        const ids = corners.map((p) => this.vertex(p));
        for (let i = 1; i < ids.length; i++) {
          const a = ids[i - 1] as number;
          const b = ids[i] as number;
          if (a === b) continue;
          const va = this.vertices[a] as Vertex;
          const vb = this.vertices[b] as Vertex;
          if (rules.closed(va, vb)) continue;
          const m = metres(va, vb);
          const speed = rules.speed(segment, va, vb);
          this.edge(a, b, m, speed);
          if (segment.direction === "both") this.edge(b, a, m, speed);
        }
      }
    }
    const order = this.vertices.map((_, i) => i);
    order.sort((i, j) => {
      const a = this.vertices[i] as Vertex;
      const b = this.vertices[j] as Vertex;
      return rules.z(a.level) - rules.z(b.level) || a.x - b.x || a.y - b.y || i - j;
    });
    this.rank = new Array<number>(order.length);
    order.forEach((v, r) => {
      this.rank[v] = r;
    });
  }

  /** Vertices on `at`'s level inside its floor box, with the straight walk from its centre. */
  entries(at: Spot): { node: number; metres: number }[] {
    return this.vertices.flatMap((p, node) =>
      p.level === at.level && inBox(at.box, p) ? [{ node, metres: gap(at, p) }] : [],
    );
  }

  private vertex(p: Vertex): number {
    const k = `${p.level} ${Math.round(p.x / JOIN_M)},${Math.round(p.y / JOIN_M)}`;
    const known = this.index.get(k);
    if (known !== undefined) return known;
    const n = this.vertices.length;
    this.vertices.push({ x: p.x, y: p.y, level: p.level });
    this.out.push([]);
    this.into.push([]);
    this.index.set(k, n);
    return n;
  }

  private edge(from: number, to: number, metres: number, speed: EdgeSpeed) {
    const e: Edge = { from, to, metres, um: micrometres(metres), speed };
    this.out[from]?.push(e);
    this.into[to]?.push(e);
  }
}
