import type * as C from "@torvel/contracts";
import {
  boundPaths,
  Distribution as DistributionSchema,
  METRES_PER_LENGTH_UNIT,
  METRES_PER_SECOND_PER_SPEED_UNIT,
} from "@torvel/contracts";
import { BASE_SCENARIO_NAME } from "@torvel/model";
import { layeredDiagram } from "../../../workspace/process/auto-layout.ts";
import { byKind, type KindTable } from "../../block-kinds.ts";
import { formatDistribution } from "../../distribution.ts";
import {
  type Assumption,
  type Block,
  type BlockOfKind,
  type Connection,
  type Divert,
  type FloorLayout,
  type FloorPath,
  type Footprint,
  type Merge,
  type ModelDocument,
  type ObjectId,
  objectId,
  type PortId,
  type ProjectSummary,
  type Scenario,
  type Setup,
  type WorkSchedule,
  type XY,
} from "../../types.ts";
import {
  embeddedQueues,
  meanOf,
  msOf,
  objectsById,
  round12,
  type ServerFiles,
  uiField,
} from "./shared.ts";

/** The editor's view of the server's project: blocks, connections, diagram and floor. */
export function filesToDocument(files: ServerFiles): ModelDocument {
  const { model } = files.project;
  const editor = files.layout.editor;
  const embedded = embeddedQueues(files);
  const queueOf = new Map([...embedded].map(([q, p]) => [p, q]));
  const objects = objectsById(files.project);
  const visible = model.objects.filter((o) => !embedded.has(o.id));
  /** Where a connection ends in the editor: a queue drawn inside a processor stands for it. */
  const uiTarget = (id: string) => embedded.get(id) ?? id;

  const connections: Connection[] = [];
  for (const c of model.connections) {
    if (embedded.has(c.from)) continue;
    const view = editor?.connections[c.id];
    const port = view?.port ?? derivedPort(c, objects.get(c.from), model.connections);
    connections.push({
      id: view?.editorId ?? c.id,
      from: objectId(c.from),
      fromPort: port,
      to: objectId(uiTarget(c.to)),
      ...(view?.route === undefined ? {} : { path: view.route }),
    });
  }

  const blocks: Record<string, Block> = {};
  for (const o of visible) {
    const queue = queueOf.get(o.id);
    blocks[o.id] = toBlock(o, {
      assumptions: assumptionsOf(o, model.assumptions),
      embeddedQueue: queue === undefined ? undefined : objects.get(queue),
      outgoing: connections.filter((c) => c.from === (o.id as string)),
      targetOf: (id) => uiTarget(id),
      rate: editor?.rateArrivals.includes(o.id) ?? false,
    });
  }

  const order = visible.map((o) => objectId(o.id));
  return {
    blocks,
    order,
    connections,
    diagram: diagramOf({ order, blocks, connections }, editor?.diagram ?? {}),
    layout: floorOf(files, visible, connections),
    movement: files.layout.movement ?? {},
    space: {
      levels: files.layout.levels,
      networks: files.layout.networks,
      walls: files.layout.walls,
      areas: files.layout.areas,
      underlays: files.layout.underlays,
      belts: files.layout.belts,
    },
    schedules: model.schedules.map(scheduleOf),
    tables: model.tables ?? [],
    entityTypes: model.entityTypes.map((t) => ({
      id: t.id,
      name: t.name,
      attributes: Object.keys(t.attributes).sort(),
      numbers: Object.keys(t.attributes)
        .filter((a) => t.attributes[a]?.type === "number")
        .sort(),
    })),
  };
}

function scheduleOf(s: C.Schedule): WorkSchedule {
  return {
    id: s.id,
    name: s.name,
    cycle: s.cycle,
    shifts: s.shifts.map((x) => ({ start: x.start, end: x.end, capacity: x.capacity ?? null })),
    breaks: s.breaks.map((x) => ({ start: x.start, end: x.end })),
    exceptions: s.exceptions.map((x) => ({ start: x.start, end: x.end })),
  };
}

/** Changeover times as their means: the editor edits one time per pair. */
function setupOf(s: NonNullable<Extract<C.ModelObject, { kind: "processor" }>["setup"]>): Setup {
  return {
    changeovers: s.changeovers.map((c) => ({ from: c.from, to: c.to, time: meanOf(c.time) })),
    otherwise: s.otherwise === undefined ? null : meanOf(s.otherwise),
  };
}

export function projectSummary(project: C.Project, revision: number): ProjectSummary {
  const scenarios: Scenario[] = project.scenarios.map((s) => ({
    id: s.id,
    name: s.name,
    overrides: s.patches.map((p) => ({
      object: objectId(p.objectId),
      parameter: p.path.join("."),
      value: show(p.value),
    })),
  }));
  const run = project.runSettings;
  return {
    name: project.name,
    revision,
    scenarios: [{ id: "baseline", name: BASE_SCENARIO_NAME, overrides: [] }, ...scenarios],
    runSettings: {
      horizon: run.horizon,
      warmup: run.warmup,
      replications: run.replications,
      seed:
        run.seedPolicy.kind === "sequential"
          ? { kind: "sequential", base: run.seedPolicy.baseSeed }
          : { kind: "explicit", count: run.seedPolicy.seeds.length },
    },
  };
}

/* ------------------------------------------------------------------ */

interface BlockContext {
  readonly assumptions: Readonly<Partial<Record<string, Assumption>>>;
  readonly embeddedQueue: C.ModelObject | undefined;
  readonly outgoing: readonly Connection[];
  readonly targetOf: (modelId: string) => string;
  readonly rate: boolean;
}

/** What every block carries whatever its kind. */
interface BaseFields {
  readonly id: ObjectId;
  readonly name: string;
  readonly assumptions: Readonly<Partial<Record<string, Assumption>>>;
  readonly note?: string;
}

function toBlock(o: C.ModelObject, ctx: BlockContext): Block {
  const base: BaseFields = {
    id: objectId(o.id),
    name: o.name,
    assumptions: ctx.assumptions,
    ...(o.description === undefined ? {} : { note: o.description }),
  };
  return byKind(TO_BLOCK, o, base, ctx);
}

/** Each model object kind as the editor's block. */
const TO_BLOCK: KindTable<C.ModelObject, Block, [base: BaseFields, ctx: BlockContext]> = {
  source: (o, base, ctx) => ({
    ...base,
    kind: "source",
    arrivals:
      ctx.rate && o.interarrival.kind === "exponential"
        ? {
            mode: "rate",
            perHour: round12(
              3_600_000 / msOf({ value: o.interarrival.mean, unit: o.interarrival.unit }),
            ),
          }
        : { mode: "interarrival", time: o.interarrival },
    limit:
      o.maxArrivals === undefined
        ? { kind: "unbounded" }
        : { kind: "finite", value: o.maxArrivals },
  }),
  sink: (_o, base) => ({ ...base, kind: "sink" }),
  queue: (o, base) => ({
    ...base,
    kind: "queue",
    capacity: o.capacity,
    discipline: typeof o.discipline === "string" ? o.discipline : "priority",
    whenFull: o.whenFull,
    timeout: o.timeout === undefined ? null : { after: o.timeout.after, action: o.timeout.kind },
  }),
  delay: (o, base) => ({ ...base, kind: "delay", duration: o.duration, capacity: o.capacity }),
  processor: (o, base, ctx) => {
    const q = ctx.embeddedQueue;
    return {
      ...base,
      kind: "processor",
      duration: o.processTime,
      servers: o.capacity,
      queueCapacity: q?.kind === "queue" ? q.capacity : { kind: "finite", value: 0 },
      resources: o.resources.map((r) => ({ pool: objectId(r.pool), quantity: r.quantity })),
      downtime:
        o.downtime === undefined
          ? null
          : {
              mtbf: meanOf(o.downtime.timeBetweenFailures),
              mttr: meanOf(o.downtime.timeToRepair),
            },
      maintenance:
        o.maintenance === undefined
          ? null
          : { every: o.maintenance.every, duration: meanOf(o.maintenance.duration) },
      setup: o.setup === undefined ? null : setupOf(o.setup),
      schedule: o.schedule ?? null,
    };
  },
  resourcePool: (o, base) => ({
    ...base,
    kind: "resourcePool",
    capacity: o.capacity,
    schedule: o.schedule ?? null,
    movement:
      o.movement === undefined
        ? null
        : {
            home: objectId(o.movement.home),
            speed: round12(
              o.movement.speed.value * METRES_PER_SECOND_PER_SPEED_UNIT[o.movement.speed.unit],
            ),
            return: o.movement.return,
          },
  }),
  router: (o, base, ctx) => ({
    ...base,
    kind: "router",
    probabilityTrue: probabilityTrue(o.rule, ctx.outgoing, ctx.targetOf),
    condition: o.rule.kind === "condition" && o.rule.cases.length === 1 ? whenOf(o.rule) : null,
  }),
  batch: (o, base) => ({ ...base, kind: "batch", size: o.size }),
  split: (o, base) => ({ ...base, kind: "split", copies: o.count }),
  transportLink: (o, base) => ({
    ...base,
    kind: "transportLink",
    speed:
      o.travel.kind === "time"
        ? 1
        : round12(o.travel.speed.value * METRES_PER_SECOND_PER_SPEED_UNIT[o.travel.speed.unit]),
    capacity: o.capacity,
    path: o.travel.kind === "path" ? o.travel.path : null,
  }),
  storage: (o, base) => ({ ...base, kind: "storage", capacity: o.capacity }),
  conveyor: (o, base) => ({
    ...base,
    kind: "conveyor",
    length:
      o.length === "drawn"
        ? "drawn"
        : round12(o.length.value * METRES_PER_LENGTH_UNIT[o.length.unit]),
    speed: round12(o.speed.value * METRES_PER_SECOND_PER_SPEED_UNIT[o.speed.unit]),
    accumulating: o.belt.kind === "accumulating",
    itemLength: round12(o.itemLength.value * METRES_PER_LENGTH_UNIT[o.itemLength.unit]),
    gap: round12(o.gap.value * METRES_PER_LENGTH_UNIT[o.gap.unit]),
    stations: o.belt.stations.map((s) => ({
      ...(s.name === undefined ? {} : { name: s.name }),
      position: round12(s.position.value * METRES_PER_LENGTH_UNIT[s.position.unit]),
      time: s.time,
      stop: "stop" in s ? s.stop : "item",
    })),
    merge: mergeOf(o.merge),
    divert: o.divert === undefined ? null : divertOf(o.divert),
  }),
  transfer: (o, base) => ({
    ...base,
    kind: "transfer",
    device: o.device,
    passTime: o.passTime,
    turnTime: o.turnTime,
    merge: mergeOf(o.merge),
    divert: o.divert === undefined ? null : divertOf(o.divert),
  }),
  tableSource: (o, base) => ({ ...base, kind: "tableSource", arrivals: o.arrivals }),
  seize: (o, base) => ({
    ...base,
    kind: "seize",
    resources: (o.resourceSets[0] ?? []).map((r) => ({
      pool: objectId(r.pool),
      quantity: r.quantity,
    })),
    alternatives: Math.max(0, o.resourceSets.length - 1),
    capacity: o.capacity,
    preemption: o.preemption,
  }),
  release: (o, base) => ({
    ...base,
    kind: "release",
    pools: o.release.kind === "all" ? [] : o.release.pools.map(objectId),
  }),
  gate: (o, base) => ({
    ...base,
    kind: "gate",
    control:
      o.control.kind === "schedule"
        ? { mode: "schedule", schedule: o.control.schedule }
        : { mode: "takt", interval: o.control.interval, count: o.control.count },
  }),
  match: (o, base) => ({
    ...base,
    kind: "match",
    types: [o.entityTypes[0] ?? null, o.entityTypes[1] ?? null],
    key: o.key ?? null,
    capacity: o.capacity,
  }),
  assemble: (o, base) => ({
    ...base,
    kind: "assemble",
    parts: o.parts.map((p) => ({ entityType: p.entityType, quantity: p.quantity })),
    output: o.outputEntityType,
  }),
  unbatch: (_o, base) => ({ ...base, kind: "unbatch" }),
  assign: (o, base) => ({ ...base, kind: "assign", assign: o.assign }),
  measureStart: (_o, base) => ({ ...base, kind: "measureStart" }),
  measureEnd: (o, base) => ({ ...base, kind: "measureEnd", starts: o.starts.map(objectId) }),
  fleet: (o, base) => ({
    ...base,
    kind: "fleet",
    vehicles: o.vehicles,
    loads: o.loads,
    vehicle: o.vehicle,
    guidance: o.guidance,
    dispatch: o.dispatch,
    parking: o.parking,
    battery: o.battery ?? null,
  }),
  fleetTransport: (o, base) => ({
    ...base,
    kind: "fleetTransport",
    fleet: objectId(o.fleet),
    capacity: o.capacity,
    loadTime: o.loadTime ?? null,
    unloadTime: o.unloadTime ?? null,
  }),
  rack: (o, base) => ({ ...base, ...contractFields(o), kind: "rack" }),
  pickTour: (o, base) => ({ ...base, ...contractFields(o), kind: "pickTour" }),
  crane: (o, base) => ({ ...base, ...contractFields(o), kind: "crane" }),
  jib: (o, base) => ({ ...base, ...contractFields(o), kind: "jib" }),
  lift: (o, base) => ({ ...base, ...contractFields(o), kind: "lift" }),
  bulkSupply: fluidBlock,
  tank: fluidBlock,
  pipe: fluidBlock,
  valve: fluidBlock,
  blender: fluidBlock,
  bulkDrain: fluidBlock,
  filler: fluidBlock,
  discharger: fluidBlock,
  railYard: (o, base) => ({
    ...base,
    kind: "railYard",
    nodes: o.nodes,
    tracks: o.tracks,
    switches: o.switches,
  }),
  train: (o, base) => ({
    ...base,
    kind: "train",
    yard: objectId(o.yard),
    locomotive: o.locomotive,
    cars: o.cars,
    start: o.start,
    itinerary: o.itinerary,
    repeat: o.repeat,
  }),
  railTransport: (o, base) => ({
    ...base,
    kind: "railTransport",
    yard: objectId(o.yard),
    loadTrack: o.loadTrack,
    unloadTrack: o.unloadTrack,
    capacity: o.capacity,
    loadTime: o.loadTime ?? null,
    unloadTime: o.unloadTime ?? null,
  }),
};

/** An object's own fields, without the ones every block carries. */
function contractFields<O extends C.ModelObject>(o: O): Omit<O, "id" | "name" | "description"> {
  const { id: _id, name: _name, description: _description, ...rest } = o;
  return rest;
}

/** A fluid object's block carries its fields as they are; the forms edit them in place. */
function fluidBlock<K extends C.FluidKind>(o: C.ObjectOfKind<K>, base: BaseFields): BlockOfKind<K> {
  const {
    id: _id,
    kind,
    name: _name,
    description: _description,
    ...spec
  } = o as C.ObjectOfKind<C.FluidKind>;
  return { ...base, kind, spec } as unknown as BlockOfKind<K>;
}

/** A one-case condition rule is the editor's two-way condition, as its expression text. */
function whenOf(rule: Extract<C.RouterRule, { kind: "condition" }>): string | null {
  return rule.cases[0]?.when ?? null;
}

/**
 * The editor's router has a true and a false output. A probability rule's
 * weight on true-port targets over the total is P(true); with only one port
 * connected, that port's weight is kept as is (the editor wrote it that way).
 */
function probabilityTrue(
  rule: C.RouterRule,
  outgoing: readonly Connection[],
  targetOf: (id: string) => string,
): number {
  if (rule.kind !== "probability") return 0.5;
  const weight = (port: PortId) =>
    rule.branches
      .filter((b) => outgoing.some((c) => c.fromPort === port && c.to === targetOf(b.to)))
      .reduce((sum, b) => sum + b.weight, 0);
  const t = weight("outT");
  const f = weight("outF");
  if (t > 0 && f > 0) return round12(t / (t + f));
  if (t > 0) return round12(t);
  if (f > 0) return round12(1 - f);
  return 0.5;
}

/**
 * Port of a connection the editor never drew: a router's first branch is
 * "true", the rest "false"; a queue's divert target takes its timeout port.
 */
function derivedPort(
  c: C.Connection,
  from: C.ModelObject | undefined,
  all: readonly C.Connection[],
): PortId {
  if (from?.kind === "queue") {
    const timeout = from.timeout;
    return timeout?.kind === "divert" && timeout.to === c.to ? "outTimeout" : "out";
  }
  if (from?.kind !== "router") return "out";
  const first =
    from.rule.kind === "probability"
      ? from.rule.branches[0]?.to
      : from.rule.kind === "condition"
        ? from.rule.cases[0]?.to
        : all.find((x) => x.from === from.id)?.to;
  return c.to === first ? "outT" : "outF";
}

function assumptionsOf(
  o: C.ModelObject,
  all: readonly C.Assumption[],
): Partial<Record<string, Assumption>> {
  const out: Partial<Record<string, Assumption>> = {};
  for (const a of all) {
    if (a.subject?.objectId !== o.id) continue;
    out[a.subject.field === undefined ? "" : uiField(o.kind, a.subject.field)] =
      a.source === undefined ? { status: a.status } : { status: a.status, source: a.source };
  }
  return out;
}

/** Stored positions where the project has them; unplaced blocks get the layered layout. */
function diagramOf(
  doc: Pick<ModelDocument, "order" | "blocks" | "connections">,
  stored: Readonly<Record<string, C.Point>>,
): Record<string, XY> {
  const missing = doc.order.some((id) => !stored[id]);
  const out: Record<string, XY> = missing ? layeredDiagram(doc) : {};
  for (const id of doc.order) {
    const at = stored[id];
    if (at) out[id] = { x: at.x, y: at.y };
  }
  return out;
}

export function footprintOf(p: C.Placement): Footprint {
  const fp = { x: p.x, y: p.y, w: p.size.width, d: p.size.depth, rotation: p.rotation };
  return p.level === undefined ? fp : { ...fp, level: p.level };
}

/** `seed` grown to take in every rail yard's nodes, so the floor runs under its tracks. */
function railExtent(
  objects: readonly C.ModelObject[],
  seed: { w: number; d: number },
): { w: number; d: number } {
  let { w, d } = seed;
  for (const o of objects)
    if (o.kind === "railYard")
      for (const n of o.nodes) {
        w = Math.max(w, n.x + 4);
        d = Math.max(d, n.y + 4);
      }
  return { w, d };
}

function floorOf(
  files: ServerFiles,
  objects: readonly C.ModelObject[],
  connections: readonly Connection[],
): FloorLayout {
  const editor = files.layout.editor;
  const footprints: Record<string, Footprint> = {};
  // A conveyor drawn as a belt is drawn by the belt alone: its placement, if any, is not shown.
  const belts = new Set<string>(files.layout.belts.map((b) => b.id));
  for (const o of objects) {
    const p = files.layout.objects[o.id];
    if (p && !belts.has(o.id)) footprints[o.id] = footprintOf(p);
  }
  const extent = Object.values(footprints).reduce(
    (acc, f) => ({
      w: Math.max(acc.w, f.x + Math.max(f.w, f.d) / 2 + 2),
      d: Math.max(acc.d, f.y + Math.max(f.w, f.d) / 2 + 2),
    }),
    railExtent(objects, movementExtent(files.layout.movement, files.layout)),
  );
  const paths: FloorPath[] = editor
    ? editor.routes.map((r) => ({
        id: r.id,
        name: r.name,
        from: objectId(r.from),
        to: objectId(r.to),
        via: r.via.map((p) => ({ x: p.x, y: p.y })),
        speed: r.speed,
      }))
    : drawnLinkPaths(files, connections);
  return {
    width: editor?.floor.width ?? Math.ceil(extent.w),
    depth: editor?.floor.depth ?? Math.ceil(extent.d),
    footprints,
    paths,
    areas: (editor?.areas ?? []).map((a) => ({
      id: a.id,
      name: a.name,
      x: a.x,
      y: a.y,
      w: a.width,
      d: a.depth,
    })),
  };
}

/** Polylines drawn for transport links, shown as floor routes from the link's feeder to its destination. */
function drawnLinkPaths(files: ServerFiles, connections: readonly Connection[]): FloorPath[] {
  const objects = objectsById(files.project);
  const out: FloorPath[] = [];
  for (const p of boundPaths(files.layout)) {
    const link = objects.get(p.transportLink);
    const from = connections.find((c) => c.to === (p.transportLink as string))?.from;
    const to = connections.find((c) => c.from === (p.transportLink as string))?.to;
    if (link?.kind !== "transportLink" || from === undefined || to === undefined) continue;
    const speed =
      link.travel.kind === "time"
        ? (lengthOf(p.points) * METRES_PER_LENGTH_UNIT.m) /
          (msOf(meanOf(link.travel.time)) / 1000 || 1)
        : link.travel.speed.value * METRES_PER_SECOND_PER_SPEED_UNIT[link.travel.speed.unit];
    out.push({
      id: p.id,
      name: link.name,
      from,
      to,
      via: p.points.slice(1, -1).map((q) => ({ x: q.x, y: q.y })),
      speed: round12(speed),
    });
  }
  return out;
}

const lengthOf = (points: readonly C.Point[]) =>
  points.slice(1).reduce((sum, q, i) => {
    const a = points[i];
    return a ? sum + Math.hypot(q.x - a.x, q.y - a.y) : sum;
  }, 0);

/**
 * A parameter of a model object as scenario tables show it (`"3"`, `"triangular(2, 3, 5) min"`),
 * or null when the object or path does not exist. `path` is dotted, as scenario patches name it.
 */
export function parameterText(project: C.Project, object: string, path: string): string | null {
  let cur: unknown = project.model.objects.find((o) => o.id === object);
  for (const key of path.split(".")) {
    if (typeof cur !== "object" || cur === null) return null;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur === undefined ? null : show(cur);
}

/**
 * Distributions go through the editor's one formatter, so arguments read in parameter order
 * (min, mode, max) and never in whatever key order the file happens to have.
 */
function show(value: unknown): string {
  if (value === undefined) return "";
  if (typeof value === "number" || typeof value === "string") return String(value);
  const parsed = DistributionSchema.safeParse(value);
  if (parsed.success) {
    const d = parsed.data;
    return `${formatDistribution(d)} ${d.unit}`;
  }
  return JSON.stringify(value);
}

/** The floor reaches past everything drawn for people and vehicles, 2 m clear. */
function movementExtent(
  movement: C.Movement | undefined,
  space: C.SpaceMarkup,
): { w: number; d: number } {
  const points = [
    ...space.networks.flatMap((n) => [
      ...n.nodes.map((p) => [p.x, p.y] as const),
      ...n.segments.flatMap((s) =>
        s.kind === "path" ? s.via.map((p) => [p.x, p.y] as const) : [],
      ),
    ]),
    ...space.walls.flatMap((w) => w.points.map((p) => [p.x, p.y] as const)),
    ...space.areas.flatMap((a) => a.polygon.map((p) => [p.x, p.y] as const)),
    ...(movement?.pedestrians?.walls.flat() ?? []),
    ...(movement?.pedestrians?.areas.flatMap((a) => a.polygon) ?? []),
    ...(movement?.traffic?.roads.flatMap((r) => r.points) ?? []),
  ];
  return points.reduce(
    (acc, [x, y]) => ({ w: Math.max(acc.w, x + 2), d: Math.max(acc.d, y + 2) }),
    { w: 10, d: 10 },
  );
}

function mergeOf(m: C.MergeRule): Merge {
  return m.kind === "firstCome" ? m : { kind: "priority", order: m.order.map(objectId) };
}

function divertOf(d: C.DivertRule): Divert {
  switch (d.kind) {
    case "roundRobin":
      return { kind: d.kind, to: d.to.map(objectId) };
    case "condition":
      return {
        kind: d.kind,
        cases: d.cases.map((c) => ({ when: c.when, to: objectId(c.to) })),
        default: objectId(d.default),
      };
    case "destination":
      return {
        kind: d.kind,
        attribute: d.attribute,
        to: d.to.map(objectId),
        default: objectId(d.default),
      };
  }
}
