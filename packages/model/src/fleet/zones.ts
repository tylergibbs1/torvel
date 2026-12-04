import { GROUND_LEVEL, type Layout, type Point, type SpaceArea } from "@torvel/contracts";
import type { EngineZoneSpan } from "@torvel/engine";
import { inPolygon } from "../space/geometry.ts";
import type { Route } from "../space/index.ts";

// The zones of a zone-controlled fleet (docs/simulation-semantics.md "Fleets"): zone areas,
// and on networks every corner. Each route lists the stretch it holds each zone over.

/** Numbers the zones routes pass: areas by their name, corners after a node drawn there. */
export class ZoneNames {
  readonly names: string[] = [];
  private readonly index = new Map<string, number>();
  private readonly nodes = new Map<string, string>();
  private readonly areas: readonly SpaceArea[];

  constructor(layout: Layout) {
    for (const network of layout.networks)
      for (const n of network.nodes) {
        const k = key(n.level ?? GROUND_LEVEL, n.x, n.y);
        if (!this.nodes.has(k)) this.nodes.set(k, n.id);
      }
    this.areas = layout.areas.filter((a) => a.rule.kind === "zone");
  }

  /** A route's zones in the order it enters them; corners only along a network. */
  along(route: Route, corners: boolean): EngineZoneSpan[] {
    const spans = [...(corners ? this.corners(route) : []), ...this.inAreas(route)];
    return spans.sort((a, b) => a.at - b.at);
  }

  /** Each corner is held from the corner until the next one, the last until the destination. */
  private corners(route: Route): EngineZoneSpan[] {
    const out: { zone: number; at: number }[] = [];
    let at = 0;
    for (let i = 1; i < route.points.length - 1; i++) {
      at += route.pieces[i - 1]?.metres ?? 0;
      const p = route.points[i];
      if (p === undefined) continue;
      out.push({ zone: this.named(key(p.level, p.x, p.y), () => this.cornerName(p)), at });
    }
    return out.map((c, i) => ({ ...c, until: out[i + 1]?.at ?? route.metres }));
  }

  /** Each zone area is held from where the route first enters it until it last leaves it. */
  private inAreas(route: Route): EngineZoneSpan[] {
    return this.areas.flatMap((area) => {
      const span = spanIn(route, area);
      return span === null
        ? []
        : [{ zone: this.named(`area ${area.id}`, () => area.name || area.id), ...span }];
    });
  }

  private cornerName(p: Point & { level: string }): string {
    return this.nodes.get(key(p.level, p.x, p.y)) ?? `(${round3(p.x)}, ${round3(p.y)})`;
  }

  private named(k: string, name: () => string): number {
    const known = this.index.get(k);
    if (known !== undefined) return known;
    const n = this.names.length;
    this.names.push(name());
    this.index.set(k, n);
    return n;
  }
}

/** Metres along `route` where it first enters `area` and last leaves it, or null. */
function spanIn(route: Route, area: SpaceArea): { at: number; until: number } | null {
  const level = area.level ?? GROUND_LEVEL;
  let at: number | null = null;
  let until = 0;
  let base = 0;
  for (const [i, piece] of route.pieces.entries()) {
    const a = route.points[i];
    const b = route.points[i + 1];
    if (a !== undefined && b !== undefined && a.level === level && b.level === level) {
      const cuts = [0, 1, ...crossings(a, b, area.polygon)].sort((x, y) => x - y);
      for (let k = 1; k < cuts.length; k++) {
        const t0 = cuts[k - 1] as number;
        const t1 = cuts[k] as number;
        const mid = (t0 + t1) / 2;
        if (
          t1 <= t0 ||
          !inPolygon({ x: a.x + (b.x - a.x) * mid, y: a.y + (b.y - a.y) * mid }, area.polygon)
        )
          continue;
        at ??= base + t0 * piece.metres;
        until = base + t1 * piece.metres;
      }
    }
    base += piece.metres;
  }
  return at === null ? null : { at, until };
}

/** Where along a-b (0..1) it crosses the polygon's edges. */
function crossings(a: Point, b: Point, polygon: readonly Point[]): number[] {
  const out: number[] = [];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i] as Point;
    const q = polygon[(i + 1) % polygon.length] as Point;
    const ex = q.x - p.x;
    const ey = q.y - p.y;
    const den = dx * ey - dy * ex;
    if (den === 0) continue;
    const t = ((p.x - a.x) * ey - (p.y - a.y) * ex) / den;
    const u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / den;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) out.push(t);
  }
  return out;
}

const key = (level: string, x: number, y: number) =>
  `${level} ${Math.round(x * 1000)},${Math.round(y * 1000)}`;
const round3 = (v: number) => Math.round(v * 1000) / 1000;
