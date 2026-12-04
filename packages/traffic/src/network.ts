import { roadLength, type TrafficScenario } from "./scenario.ts";

type Pt = readonly [number, number];

/** A polyline with cumulative lengths, for placing a vehicle at a distance along it. */
export class Path {
  private readonly xs: Float64Array;
  private readonly ys: Float64Array;
  private readonly cum: Float64Array;
  readonly length: number;

  constructor(points: readonly Pt[]) {
    this.xs = Float64Array.from(points, (p) => p[0]);
    this.ys = Float64Array.from(points, (p) => p[1]);
    this.cum = new Float64Array(points.length);
    for (let i = 1; i < points.length; i++) {
      const dx = (this.xs[i] as number) - (this.xs[i - 1] as number);
      const dy = (this.ys[i] as number) - (this.ys[i - 1] as number);
      this.cum[i] = (this.cum[i - 1] as number) + Math.sqrt(dx * dx + dy * dy);
    }
    this.length = this.cum[points.length - 1] as number;
  }

  /** The point at distance s, shifted `right` metres to the right of travel; into out[0..1]. */
  at(s: number, right: number, out: Float64Array): void {
    let i = 1;
    while (i < this.cum.length - 1 && (this.cum[i] as number) < s) i++;
    const x0 = this.xs[i - 1] as number;
    const y0 = this.ys[i - 1] as number;
    const dx = (this.xs[i] as number) - x0;
    const dy = (this.ys[i] as number) - y0;
    const seg = (this.cum[i] as number) - (this.cum[i - 1] as number);
    const f = seg > 0 ? Math.min(1, Math.max(0, (s - (this.cum[i - 1] as number)) / seg)) : 0;
    const nx = seg > 0 ? dy / seg : 0;
    const ny = seg > 0 ? -dx / seg : 0;
    out[0] = x0 + dx * f + nx * right;
    out[1] = y0 + dy * f + ny * right;
  }
}

/** A one-dimensional lane vehicles follow each other on: a road lane or a junction connector. */
export interface Lane {
  readonly index: number;
  /** The road this lane belongs to, or for a connector the road it leads into. */
  readonly road: number;
  readonly connector: boolean;
  /** Lane number on its road (0 = rightmost); for a connector, the target lane's. */
  readonly laneNo: number;
  readonly length: number;
  readonly speedLimit: number;
  readonly path: Path;
  /** Right offset of the lane centre from `path`, m. */
  readonly offset: number;
  /** Road lanes: the connector toward each next road. */
  readonly turns: Map<number, number>;
  /** Connectors: the road lane they feed; road lanes: -1. */
  readonly next: number;
  /** Connectors: the road they come from; road lanes: -1. */
  readonly fromRoad: number;
}

export interface CompiledRoad {
  readonly id: string;
  readonly lanes: readonly number[];
  readonly length: number;
}

export interface Network {
  readonly roads: readonly CompiledRoad[];
  readonly lanes: readonly Lane[];
  readonly roadIndex: ReadonlyMap<string, number>;
  /** Connector lanes leaving each road, for junction conflict checks. */
  readonly connectorsFrom: readonly (readonly number[])[];
}

/** Lanes and connectors from roads and turns. Lane k sits (lanes/2 − k − 1/2) lane widths right of the centreline. */
export function compileNetwork(s: TrafficScenario): Network {
  const lanes: Lane[] = [];
  const roadIndex = new Map(s.roads.map((r, i) => [r.id, i]));
  const roads: CompiledRoad[] = s.roads.map((r, ri) => {
    const path = new Path(r.points);
    const ids: number[] = [];
    for (let k = 0; k < r.lanes; k++) {
      ids.push(lanes.length);
      lanes.push({
        index: lanes.length,
        road: ri,
        connector: false,
        laneNo: k,
        length: path.length,
        speedLimit: r.speedLimit,
        path,
        offset: (r.lanes / 2 - k - 0.5) * r.laneWidth,
        turns: new Map(),
        next: -1,
        fromRoad: -1,
      });
    }
    return { id: r.id, lanes: ids, length: roadLength(r.points) };
  });
  const connectorsFrom: number[][] = s.roads.map(() => []);
  const tmp = new Float64Array(2);
  for (const t of s.turns) {
    const fi = roadIndex.get(t.from) as number;
    const ti = roadIndex.get(t.to) as number;
    const from = roads[fi] as CompiledRoad;
    const to = roads[ti] as CompiledRoad;
    const fromLanes = t.fromLanes ?? from.lanes.map((_, k) => k);
    for (const k of fromLanes) {
      const src = lanes[from.lanes[k] as number] as Lane;
      const targetNo = Math.min(k, to.lanes.length - 1);
      const dst = lanes[to.lanes[targetNo] as number] as Lane;
      src.path.at(src.length, src.offset, tmp);
      const a: Pt = [tmp[0] as number, tmp[1] as number];
      dst.path.at(0, dst.offset, tmp);
      const b: Pt = [tmp[0] as number, tmp[1] as number];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      // A straight connector; where roads meet end to start it is a 0.5 m stub.
      const length = Math.max(0.5, Math.sqrt(dx * dx + dy * dy));
      const index = lanes.length;
      lanes.push({
        index,
        road: ti,
        connector: true,
        laneNo: targetNo,
        length,
        speedLimit: Math.min(src.speedLimit, dst.speedLimit),
        path: new Path([a, b]),
        offset: 0,
        turns: new Map(),
        next: dst.index,
        fromRoad: fi,
      });
      src.turns.set(ti, index);
      connectorsFrom[fi]?.push(index);
    }
  }
  return { roads, lanes, roadIndex, connectorsFrom };
}
