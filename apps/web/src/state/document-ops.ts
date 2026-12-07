import {
  ObjectId as ContractObjectId,
  isArrival,
  isUnitHolder,
  type Movement,
  type Table,
  TableId,
} from "@torvel/contracts";
import { halfExtents } from "../data/geometry.ts";
import type {
  Block,
  BlockKind,
  BlockOfKind,
  Connection,
  Footprint,
  ModelDocument,
  ObjectId,
  PortId,
  WorkSchedule,
  XY,
} from "../data/types.ts";
import { BLOCK_LABEL, objectId } from "../data/types.ts";
import { parseSpaceRef, removeSpace, type SpaceRef } from "../workspace/layout/space/edit.ts";
import { type MovementRef, parseRef, remove } from "../workspace/movement/edit.ts";

/** Pure edits on the model document. Each returns a new document (or the same one if nothing changed). */

const ID_PREFIX: Record<BlockKind, string> = {
  source: "src",
  sink: "sink",
  queue: "queue",
  delay: "delay",
  processor: "proc",
  resourcePool: "pool",
  router: "route",
  batch: "batch",
  split: "split",
  transportLink: "move",
  storage: "store",
  conveyor: "belt",
  transfer: "xfer",
  seize: "seize",
  release: "release",
  gate: "gate",
  match: "match",
  assemble: "asm",
  unbatch: "unbatch",
  assign: "assign",
  measureStart: "mark",
  measureEnd: "measure",
  tableSource: "tsrc",
  fleet: "fleet",
  fleetTransport: "carry",
  rack: "rack",
  pickTour: "pick",
  crane: "crane",
  jib: "jib",
  lift: "lift",
  bulkSupply: "supply",
  tank: "tank",
  pipe: "pipe",
  valve: "valve",
  blender: "blend",
  bulkDrain: "drain",
  filler: "fill",
  discharger: "discharge",
  railYard: "yard",
  train: "train",
  railTransport: "rail",
};

const FOOTPRINT: Record<BlockKind, { w: number; d: number }> = {
  source: { w: 3, d: 3 },
  sink: { w: 2.5, d: 3 },
  queue: { w: 3, d: 2.4 },
  delay: { w: 3, d: 2 },
  processor: { w: 4, d: 3 },
  resourcePool: { w: 4, d: 2 },
  router: { w: 1.6, d: 1.6 },
  batch: { w: 2.5, d: 2.5 },
  split: { w: 2.5, d: 2.5 },
  transportLink: { w: 4, d: 1 },
  storage: { w: 6, d: 2 },
  conveyor: { w: 6, d: 1 },
  transfer: { w: 1.4, d: 1.4 },
  seize: { w: 2, d: 2 },
  release: { w: 2, d: 2 },
  gate: { w: 2, d: 1 },
  match: { w: 2.5, d: 2.5 },
  assemble: { w: 3, d: 3 },
  unbatch: { w: 2.5, d: 2.5 },
  assign: { w: 1.5, d: 1.5 },
  measureStart: { w: 1.5, d: 1.5 },
  measureEnd: { w: 1.5, d: 1.5 },
  tableSource: { w: 3, d: 3 },
  fleet: { w: 5, d: 3 },
  fleetTransport: { w: 2, d: 2 },
  // The default rack's own size: two aisles of 5 m, eight 1.5 m bays.
  rack: { w: 12, d: 10 },
  pickTour: { w: 2, d: 2 },
  crane: { w: 20, d: 10 },
  jib: { w: 12, d: 12 },
  lift: { w: 3, d: 3 },
  bulkSupply: { w: 2, d: 2 },
  tank: { w: 3, d: 3 },
  pipe: { w: 4, d: 0.6 },
  valve: { w: 1, d: 1 },
  blender: { w: 2.5, d: 2.5 },
  bulkDrain: { w: 1.5, d: 1.5 },
  filler: { w: 2.5, d: 2.5 },
  discharger: { w: 3, d: 2.5 },
  railYard: { w: 4, d: 2 },
  train: { w: 6, d: 2 },
  railTransport: { w: 2, d: 2 },
};

export function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "") || "object"
  );
}

export function uniqueId(doc: ModelDocument, kind: BlockKind, name: string): ObjectId {
  const base = `${ID_PREFIX[kind]}_${slug(name)}`;
  if (!doc.blocks[base]) return objectId(base);
  for (let i = 2; ; i++) {
    const candidate = `${base}_${i}`;
    if (!doc.blocks[candidate]) return objectId(candidate);
  }
}

export function uniqueName(doc: ModelDocument, base: string): string {
  const names = new Set(Object.values(doc.blocks).map((b) => b.name));
  if (!names.has(base)) return base;
  for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
}

interface NewBlock {
  readonly id: ObjectId;
  readonly name: string;
  readonly assumptions: Readonly<Record<string, never>>;
}

/** A new block of each kind, with what it starts with. */
const DEFAULTS: { readonly [K in BlockKind]: (base: NewBlock) => BlockOfKind<K> } = {
  source: (base) => ({
    ...base,
    kind: "source",
    arrivals: { mode: "interarrival", time: { kind: "exponential", mean: 60, unit: "s" } },
    limit: { kind: "unbounded" },
  }),
  sink: (base) => ({ ...base, kind: "sink" }),
  queue: (base) => ({
    ...base,
    kind: "queue",
    capacity: { kind: "finite", value: 10 },
    discipline: "fifo",
    whenFull: "block",
    timeout: null,
  }),
  delay: (base) => ({
    ...base,
    kind: "delay",
    duration: { kind: "constant", value: 30, unit: "s" },
    capacity: { kind: "unbounded" },
  }),
  processor: (base) => ({
    ...base,
    kind: "processor",
    duration: { kind: "triangular", min: 20, mode: 30, max: 45, unit: "s" },
    servers: 1,
    queueCapacity: { kind: "finite", value: 0 },
    resources: [],
    downtime: null,
    maintenance: null,
    setup: null,
    schedule: null,
  }),
  resourcePool: (base) => ({
    ...base,
    kind: "resourcePool",
    capacity: 1,
    schedule: null,
    movement: null,
  }),
  router: (base) => ({ ...base, kind: "router", probabilityTrue: 0.5, condition: null }),
  batch: (base) => ({ ...base, kind: "batch", size: 4 }),
  split: (base) => ({ ...base, kind: "split", copies: 2 }),
  transportLink: (base) => ({
    ...base,
    kind: "transportLink",
    speed: 1,
    capacity: { kind: "unbounded" },
    path: null,
  }),
  storage: (base) => ({ ...base, kind: "storage", capacity: { kind: "finite", value: 24 } }),
  conveyor: (base) => ({
    ...base,
    kind: "conveyor",
    length: 6,
    speed: 0.5,
    accumulating: true,
    itemLength: 0.5,
    gap: 0.1,
    stations: [],
    merge: { kind: "firstCome" },
    divert: null,
  }),
  transfer: (base) => ({
    ...base,
    kind: "transfer",
    device: "rightAngle",
    passTime: { value: 2, unit: "s" },
    turnTime: { value: 4, unit: "s" },
    merge: { kind: "firstCome" },
    divert: null,
  }),
  // Reads a table the CLI or MCP imports (data.import_table); validation names it until then.
  tableSource: (base) => ({
    ...base,
    kind: "tableSource",
    arrivals: {
      kind: "rate",
      table: TableId.parse("arrivals"),
      from: "from",
      rate: "per_hour",
      per: "h",
    },
  }),
  seize: (base) => ({
    ...base,
    kind: "seize",
    resources: [],
    alternatives: 0,
    capacity: { kind: "unbounded" },
    preemption: "none",
  }),
  release: (base) => ({ ...base, kind: "release", pools: [] }),
  gate: (base) => ({
    ...base,
    kind: "gate",
    control: { mode: "takt", interval: { value: 1, unit: "min" }, count: 1 },
  }),
  match: (base) => ({
    ...base,
    kind: "match",
    types: [null, null],
    key: null,
    capacity: { kind: "unbounded" },
  }),
  assemble: (base) => ({ ...base, kind: "assemble", parts: [], output: null }),
  unbatch: (base) => ({ ...base, kind: "unbatch" }),
  assign: (base) => ({ ...base, kind: "assign", assign: [] }),
  measureStart: (base) => ({ ...base, kind: "measureStart" }),
  measureEnd: (base) => ({ ...base, kind: "measureEnd", starts: [] }),
  fleet: (base) => ({
    ...base,
    kind: "fleet",
    vehicles: 2,
    loads: 1,
    vehicle: { kind: "preset", preset: "forklift" },
    guidance: { kind: "free", zoneControl: false },
    dispatch: { kind: "nearestIdle" },
    parking: "home",
    battery: null,
  }),
  // Carries with the model's fleet once one is chosen; validation names it until then.
  fleetTransport: (base) => ({
    ...base,
    kind: "fleetTransport",
    fleet: null,
    capacity: { kind: "unbounded" },
    loadTime: null,
    unloadTime: null,
  }),
  rack: (base) => ({
    ...base,
    kind: "rack",
    structure: {
      kind: "rack",
      aisles: 2,
      bays: 8,
      levels: 4,
      slotsPerBay: 1,
      deep: "single",
      bayWidth: { value: 1.5, unit: "m" },
      levelHeight: { value: 1.5, unit: "m" },
      aisleWidth: { value: 3, unit: "m" },
      faceDepth: { value: 1, unit: "m" },
    },
    handling: {
      units: 1,
      horizontal: { value: 2, unit: "m/s" },
      vertical: { value: 0.5, unit: "m/s" },
      motion: "simultaneous",
      handleTime: { value: 10, unit: "s" },
    },
    putAway: { kind: "nearest" },
    pick: { kind: "fifo" },
    blocked: "wait",
  }),
  // Picks on the rack and table named here once they exist; validation names them until then.
  pickTour: (base) => ({
    ...base,
    kind: "pickTour",
    rack: ContractObjectId.parse("rack"),
    orderAttribute: "order",
    lines: {
      table: TableId.parse("order_lines"),
      order: "order",
      aisle: "aisle",
      bay: "bay",
    },
    routing: "sShape",
    batch: { size: 1 },
    pickers: 1,
    speed: { value: 1, unit: "m/s" },
    pickTime: { value: 10, unit: "s" },
    setupTime: { value: 0, unit: "s" },
  }),
  crane: (base) => ({
    ...base,
    kind: "crane",
    support: "overhead",
    cranes: 1,
    bridge: { value: 1, unit: "m/s" },
    trolley: { value: 0.5, unit: "m/s" },
    hoist: { value: 0.2, unit: "m/s" },
    lift: { value: 3, unit: "m" },
    motion: "simultaneous",
    clearance: { value: 2, unit: "m" },
  }),
  jib: (base) => ({
    ...base,
    kind: "jib",
    slew: { value: 10, unit: "deg/s" },
    reach: { kind: "trolley", speed: { value: 0.5, unit: "m/s" } },
    hoist: { value: 0.2, unit: "m/s" },
    lift: { value: 2, unit: "m" },
    motion: "simultaneous",
  }),
  lift: (base) => ({
    ...base,
    kind: "lift",
    cabin: 1,
    speed: { value: 0.5, unit: "m/s" },
    doorTime: { value: 3, unit: "s" },
  }),
  // Fluid blocks start valid where they can; a blender's recipe names its inputs once connected.
  bulkSupply: (base) => ({ ...base, kind: "bulkSupply", spec: { product: "water" } }),
  tank: (base) => ({
    ...base,
    kind: "tank",
    spec: { capacity: { value: 1000, unit: "L" }, thresholds: [] },
  }),
  pipe: (base) => ({
    ...base,
    kind: "pipe",
    spec: { maxRate: { value: 10, unit: "L/s" }, priority: 0 },
  }),
  valve: (base) => ({
    ...base,
    kind: "valve",
    spec: {
      maxRate: { value: 10, unit: "L/s" },
      priority: 0,
      control: { kind: "fixed", opening: 1 },
    },
  }),
  blender: (base) => ({
    ...base,
    kind: "blender",
    spec: {
      product: "blend",
      recipe: [
        { input: ContractObjectId.parse("input_a"), parts: 1 },
        { input: ContractObjectId.parse("input_b"), parts: 1 },
      ],
    },
  }),
  bulkDrain: (base) => ({ ...base, kind: "bulkDrain", spec: {} }),
  filler: (base) => ({
    ...base,
    kind: "filler",
    spec: { amount: { value: 100, unit: "L" }, rate: { value: 5, unit: "L/s" } },
  }),
  discharger: (base) => ({
    ...base,
    kind: "discharger",
    spec: {
      amount: { kind: "fixed", amount: { value: 100, unit: "L" } },
      rate: { value: 5, unit: "L/s" },
      product: "water",
    },
  }),
  // A short line of two tracks, ready to extend with the track tool in Layout.
  railYard: (base) => ({
    ...base,
    kind: "railYard",
    nodes: [
      { id: "n1", x: 0, y: 0 },
      { id: "n2", x: 60, y: 0 },
      { id: "n3", x: 120, y: 0 },
    ],
    tracks: [
      { id: "t1", from: "n1", to: "n2" },
      { id: "t2", from: "n2", to: "n3" },
    ],
    switches: [],
  }),
  // Runs on the model's yard once one is chosen; validation names it until then.
  train: (base) => ({
    ...base,
    kind: "train",
    yard: null,
    locomotive: {
      length: { value: 20, unit: "m" },
      speed: { value: 10, unit: "m/s" },
      acceleration: { value: 0.5, unit: "m/s2" },
      deceleration: { value: 1, unit: "m/s2" },
    },
    cars: [{ count: 2, length: { value: 15, unit: "m" }, capacity: 1 }],
    start: null,
    itinerary: [],
    repeat: false,
  }),
  railTransport: (base) => ({
    ...base,
    kind: "railTransport",
    yard: null,
    loadTrack: null,
    unloadTrack: null,
    capacity: { kind: "unbounded" },
    loadTime: null,
    unloadTime: null,
  }),
};

export function defaultBlock<K extends BlockKind>(
  kind: K,
  id: ObjectId,
  name: string,
): BlockOfKind<K> {
  return DEFAULTS[kind]({ id, name, assumptions: {} });
}

export function addBlock(
  doc: ModelDocument,
  kind: BlockKind,
  at: XY,
): { doc: ModelDocument; id: ObjectId } {
  const name = uniqueName(doc, BLOCK_LABEL[kind]);
  const id = uniqueId(doc, kind, name);
  const fp = FOOTPRINT[kind];
  // New equipment lands in free floor space below the existing line.
  const ys = Object.values(doc.layout.footprints).map((f) => f.y + f.d / 2);
  const floorY = Math.min(
    doc.layout.depth - fp.d,
    (ys.length ? Math.max(...ys) : 0) + 2 + fp.d / 2,
  );
  const floorX = Math.max(fp.w / 2, Math.min(doc.layout.width - fp.w / 2, at.x / 32));
  const footprint: Footprint = {
    x: round1(floorX),
    y: round1(floorY),
    w: fp.w,
    d: fp.d,
    rotation: 0,
  };
  return {
    id,
    doc: {
      ...doc,
      blocks: { ...doc.blocks, [id]: defaultBlock(kind, id, name) },
      order: [...doc.order, id],
      diagram: { ...doc.diagram, [id]: snap(at) },
      layout: { ...doc.layout, footprints: { ...doc.layout.footprints, [id]: footprint } },
    },
  };
}

export function deleteObjects(doc: ModelDocument, ids: readonly string[]): ModelDocument {
  const gone = new Set(ids);
  const movement = removeDrawn(doc.movement, ids);
  const marked = removeSpace(
    doc.space,
    ids.map(parseSpaceRef).filter((r): r is SpaceRef => r !== null),
  );
  // A conveyor's belt is its drawing: it goes with the conveyor.
  const space = marked.belts.some((b) => gone.has(b.id))
    ? { ...marked, belts: marked.belts.filter((b) => !gone.has(b.id)) }
    : marked;
  const hit = ids.some((id) => doc.blocks[id]) || doc.connections.some((c) => gone.has(c.id));
  if (!hit)
    return movement === doc.movement && space === doc.space ? doc : { ...doc, movement, space };
  const keep = <T>(rec: Readonly<Record<string, T>>) =>
    Object.fromEntries(Object.entries(rec).filter(([k]) => !gone.has(k)));
  return {
    ...doc,
    movement,
    space,
    blocks: keep(doc.blocks),
    order: doc.order.filter((id) => !gone.has(id)),
    connections: doc.connections.filter(
      (c) => !gone.has(c.id) && !gone.has(c.from) && !gone.has(c.to),
    ),
    diagram: keep(doc.diagram),
    layout: {
      ...doc.layout,
      footprints: keep(doc.layout.footprints),
      paths: doc.layout.paths.filter((p) => !gone.has(p.from) && !gone.has(p.to)),
    },
  };
}

/** Removes the selected drawn walls, areas, roads and signals; walls last-first so indices hold. */
function removeDrawn(movement: Movement, ids: readonly string[]): Movement {
  const refs = ids
    .map(parseRef)
    .filter((r): r is MovementRef => r !== null)
    .sort((a, b) => (b.kind === "wall" ? b.index : -1) - (a.kind === "wall" ? a.index : -1));
  return refs.reduce((m, ref) => {
    const e = remove(m, ref);
    return e.ok ? e.movement : m;
  }, movement);
}

/** Copies blocks (and connections between them) with fresh ids. Returns the new ids. */
export function duplicateObjects(
  doc: ModelDocument,
  ids: readonly string[],
): { doc: ModelDocument; ids: ObjectId[] } {
  return copyBlocks(doc, doc, ids);
}

/**
 * Adds copies of `source`'s blocks `ids` to `doc`, offset from where they were, with fresh names
 * and ids and the connections among them. Duplicate copies within one document; paste copies from
 * the snapshot taken at copy time, so later edits or deletes do not change what pastes.
 */
export function copyBlocks(
  doc: ModelDocument,
  source: ModelDocument,
  ids: readonly string[],
): { doc: ModelDocument; ids: ObjectId[] } {
  let next = doc;
  const map = new Map<string, ObjectId>();
  for (const id of ids) {
    const block = source.blocks[id];
    if (!block) continue;
    const name = uniqueName(next, block.name);
    const newId = uniqueId(next, block.kind, name);
    map.set(id, newId);
    const pos = source.diagram[id] ?? { x: 0, y: 0 };
    const fp = source.layout.footprints[id];
    next = {
      ...next,
      blocks: { ...next.blocks, [newId]: { ...block, id: newId, name } },
      order: [...next.order, newId],
      diagram: { ...next.diagram, [newId]: { x: pos.x + 32, y: pos.y + 64 } },
      layout: fp
        ? {
            ...next.layout,
            footprints: {
              ...next.layout.footprints,
              [newId]: {
                ...fp,
                x: fp.x + 1,
                y: Math.min(next.layout.depth - fp.d / 2, fp.y + fp.d + 1),
              },
            },
          }
        : next.layout,
    };
  }
  const copied: Connection[] = source.connections
    .filter((c) => map.has(c.from) && map.has(c.to))
    .map((c) => {
      const { path: _path, ...rest } = c;
      return {
        ...rest,
        id: `${c.id}_copy_${map.get(c.from)}`,
        from: map.get(c.from) as ObjectId,
        to: map.get(c.to) as ObjectId,
      };
    });
  return {
    doc: { ...next, connections: [...next.connections, ...copied] },
    ids: [...map.values()],
  };
}

/**
 * Replaces the shift calendars. A Service or pool on a schedule that is gone falls back to
 * always on, so no block is left naming a missing schedule.
 */
export function setSchedules(
  doc: ModelDocument,
  schedules: readonly WorkSchedule[],
): ModelDocument {
  const ids = new Set(schedules.map((s) => s.id));
  const blocks: Record<string, Block> = {};
  for (const [id, b] of Object.entries(doc.blocks)) {
    const stale =
      (b.kind === "processor" || b.kind === "resourcePool") &&
      b.schedule !== null &&
      !ids.has(b.schedule);
    blocks[id] = stale ? { ...b, schedule: null } : b;
  }
  return { ...doc, blocks, schedules };
}

/** Adds `table`, or replaces the table with its id. The same table object changes nothing. */
export function setTable(doc: ModelDocument, table: Table): ModelDocument {
  const i = doc.tables.findIndex((x) => x.id === table.id);
  if (doc.tables[i] === table) return doc;
  const tables = i < 0 ? [...doc.tables, table] : doc.tables.map((x, j) => (j === i ? table : x));
  return { ...doc, tables };
}

export function removeTable(doc: ModelDocument, id: string): ModelDocument {
  const tables = doc.tables.filter((x) => x.id !== id);
  return tables.length === doc.tables.length ? doc : { ...doc, tables };
}

export function renameBlock(doc: ModelDocument, id: string, name: string): ModelDocument {
  const block = doc.blocks[id];
  const trimmed = name.trim();
  if (!block || trimmed === "" || trimmed === block.name) return doc;
  return { ...doc, blocks: { ...doc.blocks, [id]: { ...block, name: trimmed } } };
}

export function updateBlock<K extends Block["kind"]>(
  doc: ModelDocument,
  id: string,
  kind: K,
  update: (block: Extract<Block, { kind: K }>) => Extract<Block, { kind: K }>,
): ModelDocument {
  const block = doc.blocks[id];
  if (!block || block.kind !== kind) return doc;
  const next = update(block as Extract<Block, { kind: K }>);
  return next === block ? doc : { ...doc, blocks: { ...doc.blocks, [id]: next } };
}

export type ConnectRejection =
  | { reason: "notBlocks" }
  | { reason: "self" }
  | { reason: "noOutput"; name: string }
  | { reason: "noInput"; name: string };
export type ConnectResult =
  | { ok: true; doc: ModelDocument; id: string }
  | ({ ok: false } & ConnectRejection);

export function connect(
  doc: ModelDocument,
  from: string,
  fromPort: PortId,
  to: string,
): ConnectResult {
  const a = doc.blocks[from];
  const b = doc.blocks[to];
  if (!a || !b) return { ok: false, reason: "notBlocks" };
  if (from === to) return { ok: false, reason: "self" };
  if (a.kind === "sink" || isUnitHolder(a)) return { ok: false, reason: "noOutput", name: a.name };
  if (isArrival(b) || isUnitHolder(b)) return { ok: false, reason: "noInput", name: b.name };
  const id = `c_${from}_${fromPort}_${to}`;
  // One connection per output port: the new one replaces the old.
  const connections = doc.connections.filter((c) => !(c.from === from && c.fromPort === fromPort));
  return {
    ok: true,
    id,
    doc: { ...doc, connections: [...connections, { id, from: a.id, fromPort, to: b.id }] },
  };
}

export function moveDiagram(
  doc: ModelDocument,
  positions: Readonly<Record<string, XY>>,
): ModelDocument {
  const entries = Object.entries(positions).filter(([id]) => doc.diagram[id]);
  if (entries.length === 0) return doc;
  return { ...doc, diagram: { ...doc.diagram, ...Object.fromEntries(entries) } };
}

export function moveFootprint(doc: ModelDocument, id: string, at: XY): ModelDocument {
  const fp = doc.layout.footprints[id];
  if (!fp) return doc;
  const half = halfExtents(fp);
  const x = round1(Math.max(half.x, Math.min(doc.layout.width - half.x, at.x)));
  const y = round1(Math.max(half.y, Math.min(doc.layout.depth - half.y, at.y)));
  if (x === fp.x && y === fp.y) return doc;
  return {
    ...doc,
    layout: { ...doc.layout, footprints: { ...doc.layout.footprints, [id]: { ...fp, x, y } } },
  };
}

/** Smallest footprint side, in metres. */
export const MIN_FOOTPRINT_SIDE = 0.5;

/**
 * Sets a footprint's position, size and rotation (handle drags in Layout). Sizes are kept at or
 * above the minimum and rounded like positions; rotation is normalised to [0, 360).
 */
export function setFootprint(doc: ModelDocument, id: string, next: Footprint): ModelDocument {
  const fp = doc.layout.footprints[id];
  if (!fp) return doc;
  const w = round1(Math.max(MIN_FOOTPRINT_SIDE, next.w));
  const d = round1(Math.max(MIN_FOOTPRINT_SIDE, next.d));
  const rotation = Math.round((((next.rotation % 360) + 360) % 360) * 10) / 10;
  const sized = { ...fp, w, d, rotation };
  if (w === fp.w && d === fp.d && rotation === fp.rotation && next.x === fp.x && next.y === fp.y)
    return doc;
  const resized = {
    ...doc,
    layout: { ...doc.layout, footprints: { ...doc.layout.footprints, [id]: sized } },
  };
  return moveFootprint(resized, id, { x: next.x, y: next.y });
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const snap = (p: XY): XY => ({ x: Math.round(p.x / 16) * 16, y: Math.round(p.y / 16) * 16 });
