import type * as C from "@torvel/contracts";
import { boundPaths, Layout, Project, withBoundPaths } from "@torvel/contracts";
import { byKind, type KindTable } from "../../block-kinds.ts";
import type {
  Block,
  BlockKind,
  BlockOfKind,
  Divert,
  Duration,
  Merge,
  ModelDocument,
  WorkSchedule,
} from "../../types.ts";
import {
  embeddedQueues,
  freshSlug,
  isSlug,
  keyed,
  modelField,
  objectsById,
  round12,
  type ServerFiles,
  sameJson,
} from "./shared.ts";
import { filesToDocument, footprintOf } from "./to-document.ts";

/** Something in the editor's document the model cannot hold; `object` is the editor's id. */
export interface MappingProblem {
  readonly object: string | null;
  readonly message: string;
}

export type ToFilesResult =
  | { readonly ok: true; readonly files: ServerFiles }
  | { readonly ok: false; readonly problems: readonly MappingProblem[] };

type Json = Record<string, unknown>;

const DEFAULT_ENTITY = { id: "part", name: "Part" };
const ASSEMBLY_ENTITY = { id: "assembly", name: "Assembly" };
const BATCH_ENTITY = { id: "batch", name: "Batch" };

const DEFAULT_HEIGHT: Readonly<Record<BlockKind, number>> = {
  source: 1,
  sink: 1,
  queue: 1.2,
  delay: 1.5,
  processor: 2,
  resourcePool: 1.8,
  router: 1,
  batch: 1.5,
  split: 1.5,
  transportLink: 0.8,
  storage: 2.5,
  conveyor: 0.8,
  transfer: 0.8,
  seize: 1.2,
  release: 1.2,
  gate: 1.2,
  match: 1.5,
  assemble: 1.5,
  unbatch: 1.5,
  assign: 1,
  measureStart: 1,
  measureEnd: 1,
  tableSource: 1,
  fleet: 2,
  fleetTransport: 1,
  rack: 6,
  pickTour: 1.5,
  crane: 8,
  jib: 6,
  lift: 4,
  bulkSupply: 1.5,
  tank: 3,
  pipe: 0.4,
  valve: 0.6,
  blender: 2.5,
  bulkDrain: 1,
  filler: 2.5,
  discharger: 2,
  railYard: 0.2,
  train: 3,
  railTransport: 1,
};

/**
 * The editor's document as project files, built on the server's current files:
 * a field the editor shows unchanged keeps the model's value exactly (a
 * triangular repair time stays triangular), and everything the editor does not
 * know about (entity types, scenarios, run settings) is kept. Schedules are the document's.
 * The result is parsed with the contract schemas, so it is a valid document.
 */
export function documentToFiles(doc: ModelDocument, base: ServerFiles): ToFilesResult {
  const problems: MappingProblem[] = [];
  const problem = (object: string | null, message: string) => problems.push({ object, message });
  const baseDoc = filesToDocument(base);
  const baseObjects = objectsById(base.project);
  const baseEmbedded = embeddedQueues(base);
  const baseQueueOf = new Map([...baseEmbedded].map(([q, p]) => [p, q]));
  const takenIds = new Set<string>(doc.order);
  for (const id of doc.order) {
    if (!isSlug(id))
      problem(id, `"${id}" is not a valid object id (lowercase letters, digits, _).`);
  }

  // Processors with their own queue get a real queue object in front of them.
  const queueOf = new Map<string, string>();
  for (const id of doc.order) {
    const b = doc.blocks[id];
    if (
      b?.kind !== "processor" ||
      (b.queueCapacity.kind === "finite" && b.queueCapacity.value === 0)
    )
      continue;
    const kept = baseQueueOf.get(id);
    queueOf.set(id, kept && !takenIds.has(kept) ? kept : freshSlug(`${id}_queue`, takenIds));
    takenIds.add(queueOf.get(id) ?? "");
  }
  const modelTarget = (uiId: string) => queueOf.get(uiId) ?? uiId;

  const entityTypes = [...base.project.model.entityTypes] as Json[];
  const needEntity = (preferred: { id: string; name: string }) => {
    const existing = base.project.model.entityTypes[0]?.id;
    if (preferred === DEFAULT_ENTITY && existing) return existing;
    if (!entityTypes.some((t) => t.id === preferred.id)) {
      entityTypes.push({ id: preferred.id, name: preferred.name, attributes: {} });
    }
    return preferred.id;
  };

  const objects: Json[] = [];
  for (const id of doc.order) {
    const block = doc.blocks[id];
    if (!block) {
      problem(id, `"${id}" is listed but has no block.`);
      continue;
    }
    const baseObj = baseObjects.get(id);
    const baseBlock = baseDoc.blocks[id];
    const prev = baseObj?.kind === block.kind ? baseObj : undefined;
    const prevBlock = baseBlock?.kind === block.kind ? baseBlock : undefined;
    const queueId = queueOf.get(id);
    if (block.kind === "processor" && queueId !== undefined) {
      const q = baseObjects.get(queueId);
      objects.push({
        ...(q?.kind === "queue" ? q : { discipline: "fifo" }),
        id: queueId,
        kind: "queue",
        name: q?.kind === "queue" ? q.name : `${block.name} queue`,
        capacity: block.queueCapacity,
      });
    }
    const object = toObject(block, prev, prevBlock, {
      doc,
      baseDoc,
      modelTarget,
      needEntity,
      problem,
    });
    if (object) objects.push(object);
  }

  // Connections, in the editor's order, with the editor's id when it is not a slug.
  const connectionIds = new Set<string>();
  const views: Record<string, C.ConnectionView> = {};
  const connections: Json[] = [];
  for (const c of doc.connections) {
    const id =
      isSlug(c.id) && !connectionIds.has(c.id)
        ? c.id
        : freshSlug(`c_${c.from}_${c.to}`, connectionIds);
    connectionIds.add(id);
    connections.push({ id, from: c.from, to: modelTarget(c.to) });
    const view: Json = {};
    if (c.fromPort !== "out") view.port = c.fromPort;
    if (c.path !== undefined) view.route = c.path;
    if (id !== c.id) view.editorId = c.id;
    if (Object.keys(view).length > 0) views[id] = view as C.ConnectionView;
  }
  for (const [proc, queue] of queueOf) {
    const kept = base.project.model.connections.find((c) => c.from === queue && c.to === proc)?.id;
    const id =
      kept && !connectionIds.has(kept) ? kept : freshSlug(`c_${queue}_${proc}`, connectionIds);
    connectionIds.add(id);
    connections.push({ id, from: queue, to: proc });
  }

  const assumptions = mergeAssumptions(doc, base, baseDoc);

  const placements: Record<string, unknown> = {};
  for (const id of doc.order) {
    const block = doc.blocks[id];
    const fp = doc.layout.footprints[id];
    const p = keyed(base.layout.objects)[id];
    // A belt-drawn conveyor's placement is not shown (to-document): keep it as it was.
    if (block && !fp && p && doc.space.belts.some((b) => (b.id as string) === id))
      placements[id] = p;
    if (!block || !fp) continue;
    placements[id] =
      p && sameJson(footprintOf(p), fp)
        ? p
        : {
            x: fp.x,
            y: fp.y,
            rotation: fp.rotation,
            ...(fp.level === undefined ? {} : { level: fp.level }),
            size: {
              width: fp.w,
              depth: fp.d,
              height: p?.size.height ?? DEFAULT_HEIGHT[block.kind],
            },
          };
  }
  for (const queue of queueOf.values()) {
    const p = keyed(base.layout.objects)[queue];
    if (p) placements[queue] = p;
  }
  const links = new Set(objects.filter((o) => o.kind === "transportLink").map((o) => o.id));

  const project = Project.safeParse({
    ...base.project,
    model: {
      ...base.project.model,
      entityTypes,
      objects,
      connections,
      assumptions,
      schedules: doc.schedules.map(scheduleFile),
      // Absent, not [], when there are none: a model without tables keeps its hash.
      tables: doc.tables.length > 0 ? doc.tables : undefined,
    },
  });
  const { movement: _drawn, ...baseLayout } = base.layout;
  const drawn = doc.movement.pedestrians || doc.movement.traffic;
  const layout = Layout.safeParse({
    ...baseLayout,
    ...(drawn ? { movement: doc.movement } : {}),
    objects: placements,
    levels: doc.space.levels,
    networks: withBoundPaths(doc.space.networks, followedPaths(doc, boundPaths(doc.space), links)),
    walls: doc.space.walls,
    areas: doc.space.areas,
    underlays: doc.space.underlays,
    belts: doc.space.belts,
    editor: {
      floor: { width: doc.layout.width, depth: doc.layout.depth },
      diagram: Object.fromEntries(
        Object.entries(doc.diagram).filter(([id]) => doc.blocks[id] !== undefined),
      ),
      areas: doc.layout.areas.map((a) => ({
        id: a.id,
        name: a.name,
        x: a.x,
        y: a.y,
        width: a.w,
        depth: a.d,
      })),
      routes: doc.layout.paths.map((p) => ({
        id: p.id,
        name: p.name,
        from: p.from,
        to: p.to,
        via: p.via.map((q) => ({ x: q.x, y: q.y })),
        speed: p.speed,
      })),
      connections: views,
      embeddedQueues: Object.fromEntries([...queueOf].map(([proc, queue]) => [queue, proc])),
      rateArrivals: doc.order.filter((id) => {
        const b = doc.blocks[id];
        return b?.kind === "source" && b.arrivals.mode === "rate";
      }),
    },
  });
  if (problems.length > 0) return { ok: false, problems };
  if (!project.success || !layout.success) {
    const issues = [
      ...(project.success ? [] : project.error.issues),
      ...(layout.success ? [] : layout.error.issues),
    ];
    return {
      ok: false,
      problems: issues.map((i) => ({
        object: objectAt(i.path, objects),
        message: `${i.path.join(".")}: ${i.message}`,
      })),
    };
  }
  return { ok: true, files: { project: project.data, layout: layout.data } };
}

/* ------------------------------------------------------------------ */

interface ObjectContext {
  readonly doc: ModelDocument;
  readonly baseDoc: ModelDocument;
  readonly modelTarget: (uiId: string) => string;
  readonly needEntity: (t: { id: string; name: string }) => string;
  readonly problem: (object: string | null, message: string) => void;
}

/** A field the editor shows unchanged keeps the model's value; otherwise the editor's wins. */
/**
 * Layout paths kept for existing links, with each path a Move To follows redrawn from
 * its floor path: the equipment centres at either end and the points in between.
 */
function followedPaths(
  doc: ModelDocument,
  base: readonly C.BoundPath[],
  links: ReadonlySet<unknown>,
): C.BoundPath[] {
  const drawn = new Map<string, C.BoundPath>();
  for (const block of Object.values(doc.blocks)) {
    if (block?.kind !== "transportLink" || block.path === null) continue;
    const floor = doc.layout.paths.find((p) => p.id === block.path);
    const from = floor && doc.layout.footprints[floor.from];
    const to = floor && doc.layout.footprints[floor.to];
    if (!floor || !from || !to) continue;
    drawn.set(floor.id, {
      id: floor.id as C.PathId,
      transportLink: block.id as string as C.ObjectId,
      points: [
        { x: from.x, y: from.y },
        ...floor.via.map((q) => ({ x: q.x, y: q.y })),
        { x: to.x, y: to.y },
      ],
    });
  }
  const kept = base.filter((p) => links.has(p.transportLink) && !drawn.has(p.id));
  return [...kept, ...drawn.values()];
}

function keeper<B extends Block>(
  block: B,
  prevBlock: Block | undefined,
  prev: C.ModelObject | undefined,
) {
  const before = prevBlock as B | undefined;
  return <K extends keyof B, T>(key: K, modelKey: string, fresh: () => T): unknown => {
    if (before && prev && sameJson(block[key], before[key])) {
      return (prev as unknown as Json)[modelKey];
    }
    return fresh();
  };
}

function toObject(
  block: Block,
  prev: C.ModelObject | undefined,
  prevBlock: Block | undefined,
  ctx: ObjectContext,
): Json | null {
  const out: Json = { ...(prev ?? {}), id: block.id, kind: block.kind, name: block.name };
  if (block.note === undefined || block.note === "") delete out.description;
  else out.description = block.note;
  const set = (key: string, value: unknown) => {
    if (value === undefined) delete out[key];
    else out[key] = value;
  };
  return byKind(TO_OBJECT, block, { out, set, prev, prevBlock, ctx });
}

/** One object being written: the JSON so far, a setter that drops undefined, and what it was. */
interface ObjectDraft {
  readonly out: Json;
  readonly set: (key: string, value: unknown) => void;
  readonly prev: C.ModelObject | undefined;
  readonly prevBlock: Block | undefined;
  readonly ctx: ObjectContext;
}

const capacityOnly = (block: BlockOfKind<"storage">, { out }: ObjectDraft): Json => {
  out.capacity = block.capacity;
  return out;
};

/** Each block kind's fields as a model object; null when the block cannot be saved yet. */
const TO_OBJECT: KindTable<Block, Json | null, [draft: ObjectDraft]> = {
  source: (block, { out, set, prev, prevBlock, ctx }) => {
    const keep = keeper(block, prevBlock, prev);
    set(
      "interarrival",
      keep("arrivals", "interarrival", () =>
        block.arrivals.mode === "interarrival"
          ? block.arrivals.time
          : { kind: "exponential", mean: round12(1 / block.arrivals.perHour), unit: "h" },
      ),
    );
    set(
      "maxArrivals",
      keep("limit", "maxArrivals", () =>
        block.limit.kind === "finite" ? block.limit.value : undefined,
      ),
    );
    out.entityType = prev?.kind === "source" ? prev.entityType : ctx.needEntity(DEFAULT_ENTITY);
    return out;
  },
  sink: (_block, { out, prev }) => {
    out.disposition = prev?.kind === "sink" ? prev.disposition : "completed";
    return out;
  },
  queue: (block, { out, prev, set, ctx }) => {
    out.capacity = block.capacity;
    out.discipline = block.discipline === "priority" ? priorityDiscipline(prev) : block.discipline;
    out.whenFull = block.whenFull;
    const timeout = block.timeout;
    if (timeout === null) {
      set("timeout", undefined);
      return out;
    }
    if (timeout.action === "leave") {
      set("timeout", { kind: "leave", after: timeout.after });
      return out;
    }
    const divert = ctx.doc.connections.find(
      (c) => c.from === block.id && c.fromPort === "outTimeout",
    );
    if (divert === undefined) {
      ctx.problem(block.id, `${block.name}: connect its timeout output before saving.`);
      return null;
    }
    set("timeout", { kind: "divert", after: timeout.after, to: ctx.modelTarget(divert.to) });
    return out;
  },
  delay: (block, { out }) => {
    out.duration = block.duration;
    out.capacity = block.capacity;
    return out;
  },
  processor: (block, { out, set, prev, prevBlock }) => {
    const keep = keeper(block, prevBlock, prev);
    out.capacity = block.servers;
    set(
      "processTime",
      keep("duration", "processTime", () => block.duration),
    );
    out.resources = block.resources.map((r) => ({ pool: r.pool, quantity: r.quantity }));
    set("downtime", downtime(block, prev, prevBlock));
    set("maintenance", maintenance(block, prev, prevBlock));
    set("setup", setup(block, prev, prevBlock));
    set("schedule", block.schedule ?? undefined);
    return out;
  },
  resourcePool: (block, { out, set, prev, prevBlock }) => {
    out.capacity = block.capacity;
    set("schedule", block.schedule ?? undefined);
    const m = block.movement;
    set(
      "movement",
      keeper(block, prevBlock, prev)("movement", "movement", () =>
        m === null
          ? undefined
          : { home: m.home, speed: { value: m.speed, unit: "m/s" }, return: m.return },
      ),
    );
    return out;
  },
  router: (block, { out, prev, prevBlock, ctx }) => {
    const outgoing = ctx.doc.connections.filter((c) => c.from === block.id);
    const before = prevBlock?.kind === "router" ? prevBlock : undefined;
    const baseRule = prev?.kind === "router" ? prev.rule : undefined;
    if (
      before &&
      baseRule &&
      before.probabilityTrue === block.probabilityTrue &&
      sameJson(before.condition, block.condition) &&
      sameJson(routing(ctx.doc, block.id), routing(ctx.baseDoc, block.id))
    ) {
      out.rule = baseRule;
      return out;
    }
    if (block.condition !== null) {
      const yes = outgoing.find((c) => c.fromPort === "outT");
      const no = outgoing.find((c) => c.fromPort === "outF");
      const when = block.condition.trim();
      if (yes === undefined || no === undefined || when === "") {
        ctx.problem(block.id, `${block.name}: choose its condition and connect both outputs.`);
        return null;
      }
      out.rule = {
        kind: "condition",
        cases: [{ when, to: ctx.modelTarget(yes.to) }],
        default: ctx.modelTarget(no.to),
      };
      return out;
    }
    const p = block.probabilityTrue;
    const branches = [
      ...outgoing
        .filter((c) => c.fromPort === "outT")
        .map((c) => ({ to: ctx.modelTarget(c.to), weight: p })),
      ...outgoing
        .filter((c) => c.fromPort === "outF")
        .map((c) => ({ to: ctx.modelTarget(c.to), weight: round12(1 - p) })),
    ].filter((b) => b.weight > 0);
    if (branches.length === 0) {
      ctx.problem(block.id, `${block.name}: connect its true and false outputs before saving.`);
      return null;
    }
    out.rule = { kind: "probability", branches };
    return out;
  },
  batch: (block, { out, prev, ctx }) => {
    out.size = block.size;
    out.outputEntityType =
      prev?.kind === "batch" ? prev.outputEntityType : ctx.needEntity(BATCH_ENTITY);
    return out;
  },
  split: (block, { out, prev, ctx }) => {
    out.count = block.copies;
    out.outputEntityType =
      prev?.kind === "split" ? prev.outputEntityType : ctx.needEntity(DEFAULT_ENTITY);
    return out;
  },
  transportLink: (block, { out, set, prev, prevBlock, ctx }) => {
    const keep = keeper(block, prevBlock, prev);
    out.capacity = block.capacity;
    if (block.path !== null) {
      set("travel", {
        kind: "path",
        path: block.path,
        speed: { value: block.speed, unit: "m/s" },
      });
      return out;
    }
    set(
      "travel",
      keep("speed", "travel", () => {
        const fp = ctx.doc.layout.footprints[block.id];
        const distance =
          prev?.kind === "transportLink" && prev.travel.kind === "distance"
            ? prev.travel.distance
            : { value: fp ? Math.max(fp.w, fp.d) : 1, unit: "m" };
        return { kind: "distance", distance, speed: { value: block.speed, unit: "m/s" } };
      }),
    );
    return out;
  },
  storage: capacityOnly,
  conveyor: (block, { out }) => {
    const metres = (value: number) => ({ value, unit: "m" });
    out.length = block.length === "drawn" ? "drawn" : metres(block.length);
    out.speed = { value: block.speed, unit: "m/s" };
    out.itemLength = metres(block.itemLength);
    out.gap = metres(block.gap);
    // Only an accumulating belt says what its stations stop.
    const stations = block.stations.map(({ stop, position, ...rest }) => ({
      ...rest,
      position: metres(position),
      ...(block.accumulating ? { stop } : {}),
    }));
    out.belt = { kind: block.accumulating ? "accumulating" : "nonAccumulating", stations };
    junctionRules(block, out);
    return out;
  },
  transfer: (block, { out, prev }) => {
    out.device = block.device;
    out.passTime = block.passTime;
    out.turnTime = block.turnTime;
    if (prev?.kind === "transfer") out.straight = prev.straight;
    junctionRules(block, out);
    return out;
  },
  tableSource: (block, { out, prev, ctx }) => {
    out.arrivals = block.arrivals;
    out.entityType =
      prev?.kind === "tableSource" ? prev.entityType : ctx.needEntity(DEFAULT_ENTITY);
    return out;
  },
  seize: (block, { out, prev }) => {
    // The editor shows the preferred set; the alternatives after it are kept as modelled.
    const first = block.resources.map((r) => ({ pool: r.pool, quantity: r.quantity }));
    const rest = prev?.kind === "seize" ? prev.resourceSets.slice(1) : [];
    out.resourceSets = first.length === 0 ? rest : [first, ...rest];
    out.capacity = block.capacity;
    out.preemption = block.preemption;
    return out;
  },
  release: (block, { out }) => {
    out.release =
      block.pools.length === 0 ? { kind: "all" } : { kind: "pools", pools: [...block.pools] };
    return out;
  },
  gate: (block, { out, ctx }) => {
    const c = block.control;
    if (c.mode === "schedule" && c.schedule === null) {
      ctx.problem(block.id, `${block.name}: choose the schedule it opens with before saving.`);
      return null;
    }
    out.control =
      c.mode === "schedule"
        ? { kind: "schedule", schedule: c.schedule }
        : { kind: "takt", interval: c.interval, count: c.count };
    return out;
  },
  match: (block, { out, ctx }) => {
    const [a, b] = block.types;
    if (a === null || b === null || a === b) {
      ctx.problem(block.id, `${block.name}: choose two different entity types before saving.`);
      return null;
    }
    out.entityTypes = [a, b];
    if (block.key !== null) out.key = block.key;
    out.capacity = block.capacity;
    return out;
  },
  assemble: (block, { out, ctx }) => {
    if (block.parts.length === 0) {
      ctx.problem(block.id, `${block.name}: list the parts it assembles before saving.`);
      return null;
    }
    out.parts = block.parts.map((p) => ({ entityType: p.entityType, quantity: p.quantity }));
    out.outputEntityType = block.output ?? ctx.needEntity(ASSEMBLY_ENTITY);
    return out;
  },
  unbatch: (_block, { out }) => out,
  assign: (block, { out }) => {
    out.assign = block.assign;
    return out;
  },
  measureStart: (_block, { out }) => out,
  measureEnd: (block, { out, ctx }) => {
    if (block.starts.length === 0) {
      ctx.problem(block.id, `${block.name}: choose the Measure start it measures from.`);
      return null;
    }
    out.starts = block.starts;
    return out;
  },
  fleet: (block, { out, set }) => {
    out.vehicles = block.vehicles;
    out.loads = block.loads;
    out.vehicle = block.vehicle;
    out.guidance = block.guidance;
    out.dispatch = block.dispatch;
    out.parking = block.parking;
    set("battery", block.battery ?? undefined);
    return out;
  },
  fleetTransport: (block, { out, set, ctx }) => {
    if (block.fleet === null) {
      ctx.problem(block.id, `${block.name}: choose the fleet that carries before saving.`);
      return null;
    }
    out.fleet = block.fleet;
    out.capacity = block.capacity;
    set("loadTime", block.loadTime ?? undefined);
    set("unloadTime", block.unloadTime ?? undefined);
    return out;
  },
  rack: keepContract,
  pickTour: keepContract,
  crane: keepContract,
  jib: keepContract,
  lift: keepContract,
  bulkSupply: fluidObject,
  tank: fluidObject,
  pipe: fluidObject,
  valve: fluidObject,
  blender: fluidObject,
  bulkDrain: fluidObject,
  filler: fluidObject,
  discharger: fluidObject,
  railYard: (block, { out }) => {
    out.nodes = block.nodes;
    out.tracks = block.tracks;
    out.switches = block.switches;
    return out;
  },
  train: (block, { out, ctx }) => {
    if (block.yard === null || block.start === null) {
      ctx.problem(block.id, `${block.name}: choose its yard and start track before saving.`);
      return null;
    }
    out.yard = block.yard;
    out.locomotive = block.locomotive;
    out.cars = block.cars;
    out.start = block.start;
    out.itinerary = block.itinerary;
    out.repeat = block.repeat;
    return out;
  },
  railTransport: (block, { out, set, ctx }) => {
    if (block.yard === null || block.loadTrack === null || block.unloadTrack === null) {
      ctx.problem(
        block.id,
        `${block.name}: choose its yard and its load and unload tracks before saving.`,
      );
      return null;
    }
    out.yard = block.yard;
    out.loadTrack = block.loadTrack;
    out.unloadTrack = block.unloadTrack;
    out.capacity = block.capacity;
    set("loadTime", block.loadTime ?? undefined);
    set("unloadTime", block.unloadTime ?? undefined);
    return out;
  },
};

/** A storage block is the contract's object already: its fields go back as they are. */
function keepContract(block: Block, { out }: ObjectDraft): Json {
  const { id: _id, name: _name, assumptions: _a, note: _note, kind: _kind, ...fields } = block;
  return Object.assign(out, fields);
}

/** A fluid block's fields are the object's own, so they replace whatever it held. */
function fluidObject(block: BlockOfKind<C.FluidKind>, { out }: ObjectDraft): Json {
  for (const key of Object.keys(out))
    if (!["id", "kind", "name", "description"].includes(key)) delete out[key];
  return Object.assign(out, block.spec);
}

/** Breakdowns as exponential times with the editor's means, keeping each unchanged side as modelled. */
function downtime(
  block: BlockOfKind<"processor">,
  prev: C.ModelObject | undefined,
  prevBlock: Block | undefined,
): unknown {
  if (block.downtime === null) return undefined;
  const before = prevBlock?.kind === "processor" ? prevBlock.downtime : null;
  const kept = prev?.kind === "processor" ? prev.downtime : undefined;
  const side = (key: "mtbf" | "mttr", modelKey: "timeBetweenFailures" | "timeToRepair") => {
    const d = block.downtime?.[key];
    if (!d) return undefined;
    if (before && kept && sameJson(before[key], d)) return kept[modelKey];
    return { kind: "exponential", mean: d.value, unit: d.unit };
  };
  return {
    timeBetweenFailures: side("mtbf", "timeBetweenFailures"),
    timeToRepair: side("mttr", "timeToRepair"),
    preemption: "resume",
  };
}

/** A shift calendar as the contract writes it: a shift on full duty leaves `capacity` out. */
function scheduleFile(s: WorkSchedule): unknown {
  return {
    id: s.id,
    name: s.name,
    cycle: s.cycle,
    shifts: s.shifts.map(({ start, end, capacity }) =>
      capacity === null ? { start, end } : { start, end, capacity },
    ),
    breaks: s.breaks,
    exceptions: s.exceptions,
  };
}

/**
 * Changeovers with constant times, keeping the modelled distribution of every pair (and of
 * `otherwise`) whose mean the editor shows unchanged.
 */
function setup(
  block: BlockOfKind<"processor">,
  prev: C.ModelObject | undefined,
  prevBlock: Block | undefined,
): unknown {
  const s = block.setup;
  if (s === null) return undefined;
  const before = prevBlock?.kind === "processor" ? prevBlock.setup : null;
  const kept = prev?.kind === "processor" ? prev.setup : undefined;
  const constant = (d: Duration) => ({ kind: "constant", value: d.value, unit: d.unit });
  const changeovers = s.changeovers.map((c) => {
    const was = before?.changeovers.find((x) => x.from === c.from && x.to === c.to);
    const model = kept?.changeovers.find((x) => x.from === c.from && x.to === c.to);
    const time = was && model && sameJson(was.time, c.time) ? model.time : constant(c.time);
    return { from: c.from, to: c.to, time };
  });
  const otherwise =
    s.otherwise === null
      ? undefined
      : before?.otherwise && kept?.otherwise && sameJson(before.otherwise, s.otherwise)
        ? kept.otherwise
        : constant(s.otherwise);
  return otherwise === undefined ? { changeovers } : { changeovers, otherwise };
}

/** Planned stops with a constant duration, keeping the modelled duration while its mean is unchanged. */
function maintenance(
  block: BlockOfKind<"processor">,
  prev: C.ModelObject | undefined,
  prevBlock: Block | undefined,
): unknown {
  const m = block.maintenance;
  if (m === null) return undefined;
  const before = prevBlock?.kind === "processor" ? prevBlock.maintenance : null;
  const kept = prev?.kind === "processor" ? prev.maintenance : undefined;
  const duration =
    before && kept && sameJson(before.duration, m.duration)
      ? kept.duration
      : { kind: "constant", value: m.duration.value, unit: m.duration.unit };
  return { every: m.every, duration, clock: kept?.clock ?? "calendar" };
}

const routing = (doc: ModelDocument, id: string) =>
  doc.connections
    .filter((c) => c.from === id)
    .map((c) => `${c.fromPort}>${c.to}`)
    .sort();

/**
 * Assumptions: an object whose statuses the editor shows unchanged keeps its
 * modelled assumptions (statements, sources); a changed one gets one
 * assumption per status, reusing ids and statements where the field matches.
 */
function mergeAssumptions(
  doc: ModelDocument,
  base: ServerFiles,
  baseDoc: ModelDocument,
): unknown[] {
  const all = base.project.model.assumptions;
  const changed = new Set<string>(
    doc.order.filter((id) => {
      const b = doc.blocks[id];
      const before = baseDoc.blocks[id];
      return (
        b !== undefined &&
        !(before && before.kind === b.kind && sameJson(before.assumptions, b.assumptions))
      );
    }),
  );
  const exists = (id: string) => doc.blocks[id] !== undefined;
  const kept = all.filter(
    (a) =>
      a.subject === undefined || (exists(a.subject.objectId) && !changed.has(a.subject.objectId)),
  );
  const taken = new Set(kept.map((a) => a.id as string));
  const fresh: unknown[] = [];
  for (const id of changed) {
    const block = doc.blocks[id];
    if (!block) continue;
    for (const [key, assumption] of Object.entries(block.assumptions)) {
      if (assumption === undefined) continue;
      const { status, source } = assumption;
      const field = key === "" ? undefined : modelField(block.kind, key);
      const old = all.find(
        (a) => (a.subject?.objectId as string | undefined) === id && a.subject?.field === field,
      );
      const assumptionId =
        old && !taken.has(old.id) ? old.id : freshSlug(`a_${id}_${field ?? "all"}`, taken);
      taken.add(assumptionId);
      // The editor owns the source note: a cleared note must not come back from the old record.
      const { source: _oldSource, ...kept } = old ?? {};
      fresh.push({
        ...kept,
        id: assumptionId,
        statement:
          old?.statement ?? `${block.name}: ${key === "" ? "inputs are" : `${key} is`} ${status}.`,
        status,
        ...(source === undefined ? {} : { source }),
        subject: { objectId: id, ...(field === undefined ? {} : { field }) },
      });
    }
  }
  return [...kept, ...fresh];
}

function objectAt(path: readonly PropertyKey[], objects: readonly Json[]): string | null {
  if (path[0] === "model" && path[1] === "objects" && typeof path[2] === "number") {
    const id = objects[path[2]]?.id;
    return typeof id === "string" ? id : null;
  }
  return null;
}

/**
 * The editor only says "priority"; the rule (attribute and order) lives in the
 * project. Keep an existing rule, else rank by a number attribute "priority",
 * highest first, which validation asks the user to define if it is missing.
 */
function priorityDiscipline(prev: C.ModelObject | undefined): C.QueueDiscipline {
  if (prev?.kind === "queue" && typeof prev.discipline === "object") return prev.discipline;
  return { kind: "priority", attribute: "priority", order: "highestFirst" };
}

/** A conveyor's or transfer's merge and divert, as edited. */
function junctionRules(block: { merge: Merge; divert: Divert | null }, out: Json): void {
  out.merge = block.merge;
  if (block.divert === null) delete out.divert;
  else out.divert = block.divert;
}
