import type { ActiveStays, MotionIndex, RackStructure } from "@torvel/contracts";
import { beltPolyline } from "../../../data/belt-geometry.ts";
import { byKind, type KindTable } from "../../../data/block-kinds.ts";
import { pathPoints } from "../../../data/geometry.ts";
import type { Block, Footprint, ModelDocument, XY } from "../../../data/types.ts";
import { type RackFrame, rackFrame, slotPlace } from "../rack-geometry.ts";
import { FLEET_VEHICLE, type VehiclePose } from "./vehicles.ts";

/**
 * Where an entity is drawn, from the stays active at the playhead: pure arithmetic on the
 * motion log and the layout, so the same time always gives the same picture, scrubbing back
 * included. Floor metres (x across, y down the plan), height in metres.
 */

/** How each engine object holds entities on the floor. */
export type Holder =
  | { readonly kind: "grid"; readonly fp: Footprint; readonly top: number; readonly pitch: number }
  | {
      readonly kind: "station";
      readonly fp: Footprint;
      readonly top: number;
      /** Engine queue drawn as this station's infeed. */
      readonly infeed: boolean;
    }
  | {
      readonly kind: "route";
      readonly points: readonly XY[];
      /** Cumulative length at each point, metres. */
      readonly at: readonly number[];
      readonly length: number;
      readonly speed: number;
      readonly top: number;
    }
  /** A rack: each load in the slot the log says it took (`spot`), at its place on the shelf. */
  | {
      readonly kind: "slots";
      readonly fp: Footprint;
      readonly structure: RackStructure;
      readonly frame: RackFrame;
    }
  | {
      readonly kind: "vehicle";
      /** Where the fleet's vehicle `unit` is at `t`, null when it cannot be drawn. */
      readonly at: (unit: number, t: number) => VehiclePose | null;
    }
  | { readonly kind: "none" };

/** Where a fleet's vehicle is at some time (see `vehiclePose`); null when it cannot be drawn. */
export type RideAt = (fleet: string, unit: number, t: number) => VehiclePose | null;

/** Gap kept between parts that accumulate on a route, metres. */
export const ROUTE_PITCH = 0.55;
const GRID_PITCH = 0.5;
const LAYER = 0.36;

/** Top surfaces the entity sits on, metres; matched to the parametric models. */
export const SURFACE = {
  conveyor: 0.86,
  table: 0.95,
  dock: 0.32,
  floor: 0.02,
  /** Deck of the mobile robot that carries parts along a walked aisle. */
  carrier: 0.34,
  /** Top of a fleet vehicle. */
  vehicle: FLEET_VEHICLE.high,
} as const;

/**
 * One holder per engine object (`objects` from the motion log), from the editor document.
 * Entities in a fleet ride its vehicles, placed by `ride`.
 */
export function holders(
  doc: ModelDocument,
  objects: readonly string[],
  blockOf: ReadonlyMap<string, string>,
  ride: RideAt = () => null,
): Holder[] {
  return objects.map((id): Holder => {
    const blockId = blockOf.get(id) ?? id;
    const block = doc.blocks[blockId as keyof typeof doc.blocks];
    const fp = doc.layout.footprints[blockId as keyof typeof doc.layout.footprints];
    if (!block) return { kind: "none" };
    if (block.kind === "fleet") return { kind: "vehicle", at: (unit, t) => ride(id, unit, t) };
    if (block.kind === "transportLink") {
      const path = doc.layout.paths.find((p) => p.id === block.path);
      if (!path) return fp ? { kind: "grid", fp, top: SURFACE.floor, pitch: GRID_PITCH } : none;
      return route(pathPoints(doc.layout, path), path.speed, path.via.length === 0);
    }
    if (block.kind === "conveyor") {
      const drawn = doc.space.belts.find((b) => b.id === blockId);
      if (drawn) return route(beltPolyline(drawn), block.speed, true);
    }
    if (!fp) return none;
    return byKind(HOLDER, block, fp, blockId !== id);
  });
}

const none: Holder = { kind: "none" };
const grid = (fp: Footprint, top: number): Holder => ({ kind: "grid", fp, top, pitch: GRID_PITCH });
const floorGrid = (_b: Block, fp: Footprint) => grid(fp, SURFACE.floor);
const noHolder = () => none;

/** How each kind holds entities on its footprint; `infeed`: the engine queue in front of it. */
const HOLDER: KindTable<Block, Holder, [fp: Footprint, infeed: boolean]> = {
  processor: (_b, fp, infeed) => ({ kind: "station", fp, top: SURFACE.table, infeed }),
  queue: (_b, fp) => grid(fp, SURFACE.conveyor),
  storage: (_b, fp) => grid(fp, SURFACE.conveyor),
  // Belts drawn in Layout are routes (above); an undrawn belt holds items on its footprint.
  conveyor: (_b, fp) => grid(fp, SURFACE.conveyor),
  transfer: (_b, fp) => grid(fp, SURFACE.conveyor),
  source: (_b, fp) => grid(fp, SURFACE.dock),
  tableSource: (_b, fp) => grid(fp, SURFACE.dock),
  delay: floorGrid,
  batch: floorGrid,
  split: floorGrid,
  seize: floorGrid,
  release: noHolder,
  gate: noHolder,
  match: floorGrid,
  assemble: floorGrid,
  unbatch: floorGrid,
  assign: noHolder,
  measureStart: noHolder,
  measureEnd: noHolder,
  // Moves are placed above, as a route or on the floor; they never reach this table.
  transportLink: noHolder,
  sink: noHolder,
  resourcePool: noHolder,
  // Entities in a fleet ride its vehicles (placed above).
  fleet: noHolder,
  // Parts waiting for a vehicle, or riding one, show on the transport's own spot.
  fleetTransport: floorGrid,
  railYard: noHolder,
  // Entities aboard are drawn in their cars by the rail layer; waiting ones on the transport.
  train: noHolder,
  railTransport: floorGrid,
  router: noHolder,
  rack: (b, fp) => ({ kind: "slots", fp, structure: b.structure, frame: rackFrame(b.structure) }),
  pickTour: floorGrid,
  crane: floorGrid,
  jib: floorGrid,
  lift: floorGrid,
  // Fluid holds no entities; a filler or discharger holds the one it is working on.
  bulkSupply: noHolder,
  tank: noHolder,
  pipe: noHolder,
  valve: noHolder,
  blender: noHolder,
  bulkDrain: noHolder,
  filler: floorGrid,
  discharger: floorGrid,
};

function route(points: readonly XY[], speed: number, conveyor: boolean): Holder {
  const at = [0];
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1] as XY;
    const q = points[i] as XY;
    at.push((at[i - 1] as number) + Math.hypot(q.x - p.x, q.y - p.y));
  }
  return {
    kind: "route",
    points,
    at,
    length: at[at.length - 1] as number,
    speed,
    top: conveyor ? SURFACE.conveyor : SURFACE.carrier,
  };
}

/** Entity poses: `count` entries, xyz in floor metres (y down the plan) plus heading (radians). */
export interface Poses {
  count: number;
  readonly entity: Float64Array;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
  readonly yaw: Float64Array;
  /** 0 waiting or blocked, 1 in a timed activity (processing, travelling). */
  readonly busy: Uint8Array;
  /** 1 when a mobile robot carries it (a route that is not a conveyor). */
  readonly carried: Uint8Array;
}

export function poses(capacity: number): Poses {
  return {
    count: 0,
    entity: new Float64Array(capacity),
    x: new Float64Array(capacity),
    y: new Float64Array(capacity),
    z: new Float64Array(capacity),
    yaw: new Float64Array(capacity),
    busy: new Uint8Array(capacity),
    carried: new Uint8Array(capacity),
  };
}

/**
 * Places every entity active at `t` (ms). Stays come grouped by object in arrival order, so
 * a route's leader is placed first and each follower stops a pitch behind the one ahead: a
 * conveyor accumulates exactly as the log says parts were blocked at its end.
 */
export function placeAt(
  index: MotionIndex,
  hold: readonly Holder[],
  t: number,
  active: ActiveStays,
  out: Poses,
): void {
  index.at(t, active);
  const store = index.store;
  let n = 0;
  let ahead = Number.POSITIVE_INFINITY;
  /** Loads already placed in each slot of the rack being placed. */
  const inSlot = new Map<number, number>();
  /** Loads placed so far on each vehicle ("object unit"): later ones stack on top. */
  const aboard = new Map<string, number>();
  for (let i = 0; i < active.count && n < out.x.length; i++) {
    const s = active.stay[i] as number;
    const h = hold[store.object[s] as number];
    if (!h || h.kind === "none") continue;
    if (h.kind === "vehicle") {
      const unit = store.unit[s] as number;
      const pose = h.at(unit, t);
      if (pose === null) continue;
      const key = `${store.object[s]} ${unit}`;
      const below = aboard.get(key) ?? 0;
      aboard.set(key, below + 1);
      out.entity[n] = store.entity[s] as number;
      out.busy[n] = 1;
      out.carried[n] = 0;
      out.x[n] = pose.x;
      out.y[n] = pose.y;
      out.z[n] = pose.z + SURFACE.vehicle + below * LAYER;
      out.yaw[n] = pose.yaw;
      n++;
      continue;
    }
    const rank = active.rank[i] as number;
    const done = store.doneMs[s] as number;
    const working = done < 0 || done >= t;
    out.entity[n] = store.entity[s] as number;
    out.busy[n] = working ? 1 : 0;
    out.carried[n] = h.kind === "route" && h.top === SURFACE.carrier ? 1 : 0;
    if (h.kind === "route") {
      if (rank === 0) ahead = Number.POSITIVE_INFINITY;
      const inMs = store.inMs[s] as number;
      // Exact from the log once travel finished; until then (only at the live edge) from speed.
      const target =
        done >= 0
          ? Math.min(1, (t - inMs) / Math.max(1, done - inMs))
          : Math.min(1, (((t - inMs) / 1000) * h.speed) / Math.max(h.length, 1e-6));
      const along = Math.min(target, ahead - ROUTE_PITCH / h.length);
      ahead = Math.max(0, along);
      pointOn(h, ahead, out, n);
      out.z[n] = h.top;
      n++;
      continue;
    }
    if (h.kind === "slots") {
      if (rank === 0) inSlot.clear();
      const spot = store.spot[s] as number;
      const k = inSlot.get(spot) ?? 0;
      inSlot.set(spot, k + 1);
      // Loads on their way in or out wait at the rack's front.
      if (!rackSlot(h, spot, k, out, n)) gridSlot(ioPoint(h.fp), rank, out, n);
      n++;
      continue;
    }
    if (h.kind === "station") stationSlot(h, rank, out, n);
    else gridSlot(h, rank, out, n);
    n++;
  }
  out.count = n;
}

function pointOn(h: Extract<Holder, { kind: "route" }>, f: number, out: Poses, n: number) {
  const d = f * h.length;
  let i = 1;
  while (i < h.points.length - 1 && (h.at[i] as number) < d) i++;
  const p = h.points[i - 1] as XY;
  const q = h.points[i] as XY;
  const seg = (h.at[i] as number) - (h.at[i - 1] as number);
  const k = seg > 0 ? (d - (h.at[i - 1] as number)) / seg : 0;
  out.x[n] = p.x + (q.x - p.x) * k;
  out.y[n] = p.y + (q.y - p.y) * k;
  out.yaw[n] = Math.atan2(q.y - p.y, q.x - p.x);
}

type GridHolder = Extract<Holder, { kind: "grid" }>;

const ioPoint = (fp: Footprint): GridHolder => ({
  kind: "grid",
  fp: { ...fp, w: 1, d: 1 },
  top: SURFACE.floor,
  pitch: GRID_PITCH,
});

/** A stored load on its shelf, turned with the rack; false while it has no slot. */
function rackSlot(
  h: Extract<Holder, { kind: "slots" }>,
  spot: number,
  k: number,
  out: Poses,
  n: number,
): boolean {
  const at = spot < 0 ? null : slotPlace(h.structure, h.frame, spot, k);
  if (at === null) return false;
  const [lx, y, lz] = at;
  const a = (h.fp.rotation * Math.PI) / 180;
  out.x[n] = h.fp.x + lx * Math.cos(a) - lz * Math.sin(a);
  out.y[n] = h.fp.y + lx * Math.sin(a) + lz * Math.cos(a);
  out.z[n] = y;
  out.yaw[n] = a;
  return true;
}

/** Rows across the footprint from its outfeed (+x) back; full layers stack upward. */
function gridSlot(h: GridHolder, rank: number, out: Poses, n: number) {
  const { fp, pitch } = h;
  const cols = Math.max(1, Math.floor((fp.w - 0.2) / pitch));
  const rows = Math.max(1, Math.floor((fp.d - 0.2) / pitch));
  const perLayer = cols * rows;
  const layer = Math.floor(rank / perLayer);
  const r = rank % perLayer;
  const col = Math.floor(r / rows);
  const row = r % rows;
  out.x[n] = fp.x + fp.w / 2 - 0.1 - pitch / 2 - col * pitch;
  out.y[n] = fp.y - ((rows - 1) * pitch) / 2 + row * pitch;
  out.z[n] = h.top + layer * LAYER;
  out.yaw[n] = 0;
}

/** Processing: on the machine table, one place per server; infeed: a line before the machine. */
function stationSlot(h: Extract<Holder, { kind: "station" }>, rank: number, out: Poses, n: number) {
  const { fp } = h;
  if (h.infeed) {
    out.x[n] = fp.x - fp.w / 2 - 0.35 - rank * GRID_PITCH;
    out.y[n] = fp.y + fp.d * 0.3;
    out.z[n] = SURFACE.floor;
  } else {
    // On the loading table (machine-parts: centred 0.3 w before the middle, 0.62 d deep).
    const across = Math.max(1, Math.floor((fp.d * 0.6) / 0.5));
    out.x[n] = fp.x - fp.w * 0.3 - Math.floor(rank / across) * 0.5;
    out.y[n] = fp.y - ((across - 1) * 0.5) / 2 + (rank % across) * 0.5;
    out.z[n] = h.top;
  }
  out.yaw[n] = 0;
}
