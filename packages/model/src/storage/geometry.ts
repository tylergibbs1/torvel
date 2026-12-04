import {
  type AngularSpeed,
  DEGREES_PER_SECOND_PER_ANGULAR_SPEED_UNIT,
  DetMath,
  type Layout,
  type Length,
  METRES_PER_LENGTH_UNIT,
  METRES_PER_SECOND_PER_SPEED_UNIT,
  type Model,
  type ObjectId,
  type ObjectOfKind,
  type RackHandling,
  type RackStructure,
  type Speed,
} from "@torvel/contracts";
import { roundHalfEven } from "@torvel/engine";
import type { FlowGraph } from "../graph.ts";

// Geometry of the storage family (docs/simulation-semantics.md, "Storage and lifting"): a rack's
// slots in address order and their trips from the I/O point, the aisles a picker walks, and the
// places cranes and lifts serve, read from the floor plan. Only + - * / min max abs, so every
// value is the same on every runtime.

export const metres = (l: Length): number => l.value * METRES_PER_LENGTH_UNIT[l.unit];
export const mps = (s: Speed): number => s.value * METRES_PER_SECOND_PER_SPEED_UNIT[s.unit];
export const degreesPerSecond = (s: AngularSpeed): number =>
  s.value * DEGREES_PER_SECOND_PER_ANGULAR_SPEED_UNIT[s.unit];

/** One slot: its address and its place in rack metres (x across aisles, y along, z up). */
export interface Slot {
  readonly aisle: number;
  readonly bay: number;
  readonly level: number;
  readonly side: 0 | 1;
  readonly slot: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly capacity: number;
}

/** Most slots one rack may have: each is state the engine keeps. */
export const MAX_RACK_SLOTS = 200_000;

export function slotCount(s: RackStructure): number {
  return s.kind === "rack"
    ? s.aisles * s.bays * s.levels * 2 * s.slotsPerBay
    : s.aisles * s.lanes * 2;
}

/** Loads the whole rack holds. */
export function rackCapacity(s: RackStructure): number {
  return s.kind === "rack"
    ? slotCount(s) * (s.deep === "double" ? 2 : 1)
    : slotCount(s) * s.laneDepth * s.stack;
}

/** Distance between neighbouring aisles' centre lines, and the length of an aisle. */
export function aisleGrid(s: RackStructure): { pitch: number; length: number } {
  if (s.kind === "rack")
    return {
      pitch: metres(s.aisleWidth) + 2 * metres(s.faceDepth),
      length: s.bays * metres(s.bayWidth),
    };
  return {
    pitch: metres(s.aisleWidth) + 2 * s.laneDepth * metres(s.loadDepth),
    length: s.lanes * metres(s.laneWidth),
  };
}

/** Every slot of `s` in address order: aisle, bay, level, side, slot. */
export function slotsOf(s: RackStructure): Slot[] {
  const { pitch } = aisleGrid(s);
  const out: Slot[] = [];
  if (s.kind === "floor") {
    const width = metres(s.laneWidth);
    const capacity = s.laneDepth * s.stack;
    for (let a = 1; a <= s.aisles; a++)
      for (let lane = 1; lane <= s.lanes; lane++)
        for (const side of [0, 1] as const)
          out.push({
            aisle: a,
            bay: lane,
            level: 1,
            side,
            slot: 1,
            x: (a - 1) * pitch,
            y: (lane - 0.5) * width,
            z: 0,
            capacity,
          });
    return out;
  }
  const bay = metres(s.bayWidth);
  const height = metres(s.levelHeight);
  const capacity = s.deep === "double" ? 2 : 1;
  for (let a = 1; a <= s.aisles; a++)
    for (let b = 1; b <= s.bays; b++)
      for (let l = 1; l <= s.levels; l++)
        for (const side of [0, 1] as const)
          for (let k = 1; k <= s.slotsPerBay; k++)
            out.push({
              aisle: a,
              bay: b,
              level: l,
              side,
              slot: k,
              x: (a - 1) * pitch,
              y: (b - 1) * bay + ((k - 0.5) * bay) / s.slotsPerBay,
              z: (l - 1) * height,
              capacity,
            });
  return out;
}

/** Ticks of a one-way trip from the I/O point to `slot`. */
export function tripTicks(slot: Slot, h: RackHandling): number {
  const across = (slot.x + slot.y) / mps(h.horizontal);
  const up = slot.z / mps(h.vertical);
  return roundHalfEven((h.motion === "simultaneous" ? Math.max(across, up) : across + up) * 1000);
}

// ---------------------------------------------------------------- cranes and lifts

export interface CranePlaces {
  readonly runway: number;
  readonly span: number;
  readonly pickups: readonly { readonly from: ObjectId; readonly u: number; readonly v: number }[];
  readonly drop: { readonly u: number; readonly v: number };
}

/** A jib's reach and places round its mast: metres out, degrees from its own x axis. */
export interface JibPlaces {
  readonly reach: number;
  readonly pickups: readonly {
    readonly from: ObjectId;
    readonly r: number;
    readonly phi: number;
  }[];
  readonly drop: { readonly r: number; readonly phi: number };
}

export interface LiftLevels {
  readonly start: number;
  readonly to: number;
  readonly inputs: readonly { readonly from: ObjectId; readonly elevation: number }[];
}

export type StorageProblem =
  | { readonly kind: "ends"; readonly inputs: number; readonly outputs: number }
  | { readonly kind: "unplaced"; readonly object: ObjectId };

export type StoragePlaces = ReadonlyMap<
  string,
  | { readonly ok: true; readonly crane: CranePlaces }
  | { readonly ok: true; readonly jib: JibPlaces }
  | { readonly ok: true; readonly lift: LiftLevels }
  | { readonly ok: false; readonly problem: StorageProblem }
>;

const placementOf = (layout: Layout, id: string) => layout.objects[id as ObjectId];

const clamp = (x: number, hi: number) => Math.min(hi, Math.max(0, x));

/**
 * `p` in the crane's own frame: along its width from the left end, across its depth, turned
 * back by the placement's rotation (any angle; whole quarter turns are exact).
 */
function local(
  at: { x: number; y: number; rotation: number; size: { width: number; depth: number } },
  p: { x: number; y: number },
): { u: number; v: number } {
  const dx = p.x - at.x;
  const dy = p.y - at.y;
  const c = DetMath.cosDeg(at.rotation);
  const s = DetMath.sinDeg(at.rotation);
  const lx = dx * c + dy * s;
  const ly = dy * c - dx * s;
  const { width, depth } = at.size;
  return { u: clamp(lx + width / 2, width), v: clamp(ly + depth / 2, depth) };
}

type Crane = ObjectOfKind<"crane">;
type Jib = ObjectOfKind<"jib">;
type Lift = ObjectOfKind<"lift">;

function cranePlaces(c: Crane, layout: Layout, graph: FlowGraph) {
  const inputs = graph.inputs.get(c.id) ?? [];
  const outputs = graph.outputs.get(c.id) ?? [];
  const to = outputs[0];
  if (inputs.length === 0 || outputs.length !== 1 || to === undefined)
    return { ok: false as const, problem: ends(inputs.length, outputs.length) };
  const at = placementOf(layout, c.id);
  if (at === undefined) return { ok: false as const, problem: unplaced(c.id) };
  for (const id of [...inputs, to])
    if (placementOf(layout, id) === undefined)
      return { ok: false as const, problem: unplaced(id as ObjectId) };
  const place = (id: string) => local(at, placementOf(layout, id) as { x: number; y: number });
  return {
    ok: true as const,
    crane: {
      runway: at.size.width,
      span: at.size.depth,
      pickups: inputs.map((from) => ({ from: from as ObjectId, ...place(from) })),
      drop: place(to),
    },
  };
}

/** Where a jib picks and drops: each place turned into its frame, then in polar terms. */
function jibPlaces(j: Jib, layout: Layout, graph: FlowGraph) {
  const inputs = graph.inputs.get(j.id) ?? [];
  const outputs = graph.outputs.get(j.id) ?? [];
  const to = outputs[0];
  if (inputs.length === 0 || outputs.length !== 1 || to === undefined)
    return { ok: false as const, problem: ends(inputs.length, outputs.length) };
  const at = placementOf(layout, j.id);
  if (at === undefined) return { ok: false as const, problem: unplaced(j.id) };
  for (const id of [...inputs, to])
    if (placementOf(layout, id) === undefined)
      return { ok: false as const, problem: unplaced(id as ObjectId) };
  const boom = j.reach.kind === "luff" ? metres(j.reach.boom) : Number.POSITIVE_INFINITY;
  const reach = Math.min(Math.min(at.size.width, at.size.depth) / 2, boom);
  const place = (id: string) => {
    const { u, v } = local(at, placementOf(layout, id) as { x: number; y: number });
    const [x, y] = [u - at.size.width / 2, v - at.size.depth / 2];
    return { r: Math.min(reach, Math.sqrt(x * x + y * y)), phi: DetMath.atan2Deg(y, x) };
  };
  return {
    ok: true as const,
    jib: {
      reach,
      pickups: inputs.map((from) => ({ from: from as ObjectId, ...place(from) })),
      drop: place(to),
    },
  };
}

function liftLevels(l: Lift, layout: Layout, graph: FlowGraph) {
  const inputs = graph.inputs.get(l.id) ?? [];
  const outputs = graph.outputs.get(l.id) ?? [];
  const to = outputs[0];
  if (inputs.length === 0 || outputs.length !== 1 || to === undefined)
    return { ok: false as const, problem: ends(inputs.length, outputs.length) };
  const elevations = new Map(layout.levels.map((v) => [v.id as string, v.elevation]));
  const elevation = (id: string): number | null => {
    const at = placementOf(layout, id);
    if (at === undefined) return null;
    return at.level === undefined ? 0 : (elevations.get(at.level) ?? 0);
  };
  for (const id of [l.id, ...inputs, to])
    if (elevation(id) === null) return { ok: false as const, problem: unplaced(id as ObjectId) };
  return {
    ok: true as const,
    lift: {
      start: elevation(l.id) as number,
      to: elevation(to) as number,
      inputs: inputs.map((from) => ({
        from: from as ObjectId,
        elevation: elevation(from) as number,
      })),
    },
  };
}

const ends = (inputs: number, outputs: number): StorageProblem => ({
  kind: "ends",
  inputs,
  outputs,
});
const unplaced = (object: ObjectId): StorageProblem => ({ kind: "unplaced", object });

/** The places of every crane and the levels of every lift; none without a layout. */
export function resolveStoragePlaces(
  model: Model,
  layout: Layout | undefined,
  graph: FlowGraph,
): StoragePlaces {
  const out = new Map<
    string,
    ReturnType<typeof cranePlaces> | ReturnType<typeof jibPlaces> | ReturnType<typeof liftLevels>
  >();
  if (layout === undefined) return out;
  for (const o of model.objects) {
    if (o.kind === "crane") out.set(o.id, cranePlaces(o, layout, graph));
    if (o.kind === "jib") out.set(o.id, jibPlaces(o, layout, graph));
    if (o.kind === "lift") out.set(o.id, liftLevels(o, layout, graph));
  }
  return out;
}
