import {
  METRES_PER_LENGTH_UNIT,
  type ObjectOfKind,
  type RailNode,
  type Track,
} from "@torvel/contracts";

// A rail yard's tracks as numbers: what validation checks and the compiler hands the engine.

type Yard = ObjectOfKind<"railYard">;

/** Metres of a track: its `length`, else the straight line between its nodes. */
export function trackMetres(t: Track, nodes: ReadonlyMap<string, RailNode>): number {
  if (t.length !== undefined) return t.length.value * METRES_PER_LENGTH_UNIT[t.length.unit];
  const a = nodes.get(t.from);
  const b = nodes.get(t.to);
  if (a === undefined || b === undefined) return 0;
  // sqrt is exactly rounded on every runtime; Math.hypot is not.
  return Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y));
}

/** Indices of a yard's nodes and tracks by id. */
export function yardIndex(y: Yard) {
  const nodes = new Map(y.nodes.map((n, i) => [n.id, i] as const));
  const tracks = new Map(y.tracks.map((t, i) => [t.id, i] as const));
  const nodeById = new Map(y.nodes.map((n) => [n.id, n] as const));
  return { nodes, tracks, nodeById };
}

/** Length of a train standing on its start track, metres. */
export function trainMetres(t: ObjectOfKind<"train">): number {
  const m = (l: { value: number; unit: "m" | "mm" }) => l.value * METRES_PER_LENGTH_UNIT[l.unit];
  return t.cars.reduce((sum, c) => sum + c.count * m(c.length), m(t.locomotive.length));
}
