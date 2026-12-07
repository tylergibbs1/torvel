import { METRES_PER_LENGTH_UNIT } from "@torvel/contracts";
import { type RailYardBlock, trackLength } from "../../data/rail.ts";
import type { BlockOfKind } from "../../data/types.ts";

/**
 * Where a yard's tracks, signals and vehicles lie on the floor plan (metres, the floor's own
 * frame). A track runs straight between its nodes; when it states a running length other than
 * that line, distances along it are scaled onto the line, so a train still fills the track it
 * stands on.
 */

export type Pt = readonly [number, number];

export interface TrackLine {
  readonly id: string;
  readonly from: Pt;
  readonly to: Pt;
  /** Running length, metres (what the engine measures along). */
  readonly length: number;
}

export function trackLines(yard: RailYardBlock): ReadonlyMap<string, TrackLine> {
  const at = new Map(yard.nodes.map((n) => [n.id, [n.x, n.y] as const]));
  const out = new Map<string, TrackLine>();
  for (const t of yard.tracks) {
    const from = at.get(t.from);
    const to = at.get(t.to);
    if (from && to) out.set(t.id, { id: t.id, from, to, length: trackLength(yard, t) });
  }
  return out;
}

/** A point on the plan and the way a vehicle there faces (radians, plan x toward plan y). */
export interface Placed {
  readonly at: Pt;
  readonly heading: number;
}

const lerp = (a: Pt, b: Pt, f: number): Pt => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];

/**
 * The point `metres` along a path of directed tracks (`id>` from the track's `from` node, `id<`
 * back), clamped to the path; null when the path names a track the yard does not have.
 */
export function pointAlong(
  lines: ReadonlyMap<string, TrackLine>,
  path: readonly string[],
  metres: number,
): Placed | null {
  let left = Math.max(0, metres);
  let last: Placed | null = null;
  for (const step of path) {
    const line = lines.get(step.slice(0, -1));
    if (!line) return null;
    const [a, b] = step.endsWith(">") ? [line.from, line.to] : [line.to, line.from];
    const heading = Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (left <= line.length || line.length === 0)
      return { at: lerp(a, b, line.length === 0 ? 1 : left / line.length), heading };
    left -= line.length;
    last = { at: b, heading };
  }
  return last;
}

export interface VehicleBox {
  readonly at: Pt;
  readonly heading: number;
  /** Drawn length along the track, metres. */
  readonly length: number;
  readonly loco: boolean;
  /** Entities aboard. */
  readonly loaded: number;
}

/** Room left between coupled vehicles in the drawing, metres. */
const GAP = 0.6;

/**
 * The boxes of a train or cut whose vehicles (rear first) lie along `path`, the front `front`
 * metres along. Each box spans the chord between its vehicle's ends, so one over a node still
 * sits on both tracks.
 */
export function bodyBoxes(
  lines: ReadonlyMap<string, TrackLine>,
  body: {
    readonly path: readonly string[];
    readonly front: number;
    readonly vehicles: readonly {
      readonly metres: number;
      readonly loco: boolean;
      readonly loaded: number;
    }[];
  },
): VehicleBox[] {
  const out: VehicleBox[] = [];
  let end = body.front;
  for (let i = body.vehicles.length - 1; i >= 0; i--) {
    const v = body.vehicles[i] as (typeof body.vehicles)[number];
    const start = end - v.metres;
    const a = pointAlong(lines, body.path, start + GAP / 2);
    const b = pointAlong(lines, body.path, end - GAP / 2);
    end = start;
    if (!a || !b) continue;
    const length = Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1]);
    out.push({
      at: lerp(a.at, b.at, 0.5),
      heading: length > 1e-6 ? Math.atan2(b.at[1] - a.at[1], b.at[0] - a.at[0]) : b.heading,
      length,
      loco: v.loco,
      loaded: v.loaded,
    });
  }
  return out;
}

const metres = (l: { readonly value: number; readonly unit: "m" | "mm" }) =>
  l.value * METRES_PER_LENGTH_UNIT[l.unit];

/**
 * Where a train stands before the run moves it: on its start track, locomotive at the end by
 * its `facing` node, cars behind. Null until it has a start track the yard has.
 */
export function standingBody(yard: RailYardBlock, train: BlockOfKind<"train">) {
  const start = train.start;
  const track = start && yard.tracks.find((t) => t.id === start.track);
  if (!start || !track) return null;
  const cars = train.cars.flatMap((g) =>
    Array.from({ length: g.count }, () => ({ metres: metres(g.length), loco: false, loaded: 0 })),
  );
  return {
    path: [`${track.id}${track.to === start.facing ? ">" : "<"}`],
    front: trackLength(yard, track),
    vehicles: [...cars, { metres: metres(train.locomotive.length), loco: true, loaded: 0 }],
  };
}

/** How far a signal stands back from its track's end, and beside it, metres. */
const SIGNAL_BACK = 2;
const SIGNAL_SIDE = 1.6;

export interface SignalAt {
  readonly track: string;
  readonly at: Pt;
}

/**
 * The signals guarding entry into each block: one at each end of every track, on the right of
 * a train entering there. Each shows its own track's block state.
 */
export function signalsOf(lines: ReadonlyMap<string, TrackLine>): SignalAt[] {
  const out: SignalAt[] = [];
  for (const line of lines.values()) {
    const len = Math.hypot(line.to[0] - line.from[0], line.to[1] - line.from[1]);
    if (len < 1e-6) continue;
    const back = Math.min(SIGNAL_BACK, len / 4) / len;
    for (const [a, b] of [
      [line.from, line.to],
      [line.to, line.from],
    ] as const) {
      const ux = (b[0] - a[0]) / len;
      const uy = (b[1] - a[1]) / len;
      const p = lerp(a, b, back);
      // Right of travel with plan y pointing down the screen: (−uy, ux).
      out.push({ track: line.id, at: [p[0] - uy * SIGNAL_SIDE, p[1] + ux * SIGNAL_SIDE] });
    }
  }
  return out;
}

/** Distance from `p` to the segment `a`–`b`. */
function toSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const f =
    len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + dx * f), p[1] - (a[1] + dy * f));
}

/** A track or switch of a yard, as the selection names it (`rail:<yard>/<kind>/<id>`). */
export type RailRef = {
  readonly yard: string;
  readonly kind: "track" | "switch";
  /** The track's id, or the node the switch stands at. */
  readonly id: string;
};

export const railRefId = (r: RailRef): string => `rail:${r.yard}/${r.kind}/${r.id}`;

export function parseRailRef(id: string): RailRef | null {
  const m = /^rail:([^/]+)\/(track|switch)\/(.+)$/.exec(id);
  if (!m?.[1] || !m[3]) return null;
  return { yard: m[1], kind: m[2] === "switch" ? "switch" : "track", id: m[3] };
}

/**
 * The nearest switch of any yard within `slop` metres of `p`; failing that, the nearest track.
 * A switch wins over the tracks meeting at it.
 */
export function hitRail(yards: readonly RailYardBlock[], p: Pt, slop: number): RailRef | null {
  const nearest = (candidates: readonly (readonly [RailRef, number])[]) => {
    let best: RailRef | null = null;
    let bestD = slop;
    for (const [ref, d] of candidates)
      if (d <= bestD) {
        best = ref;
        bestD = d;
      }
    return best;
  };
  const switches = yards.flatMap((yard) =>
    yard.switches.flatMap((s) => {
      const n = yard.nodes.find((x) => x.id === s.node);
      return n
        ? [
            [
              { yard: yard.id, kind: "switch", id: s.node },
              Math.hypot(n.x - p[0], n.y - p[1]),
            ] as const,
          ]
        : [];
    }),
  );
  const tracks = yards.flatMap((yard) =>
    [...trackLines(yard).values()].map(
      (line) =>
        [{ yard: yard.id, kind: "track", id: line.id }, toSegment(p, line.from, line.to)] as const,
    ),
  );
  return nearest(switches) ?? nearest(tracks);
}
