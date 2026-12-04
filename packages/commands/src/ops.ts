import {
  Assumption,
  boundPaths,
  ConnectionId,
  EditorLayout,
  EntityType,
  hasMarkup,
  Layout,
  MARKUP_KINDS,
  MarkupItem,
  ModelObject,
  type Network,
  ObjectId,
  PedestrianSpace,
  Placement,
  Project,
  RoadNetwork,
  RunSettings,
  resolveObjectKind,
  Schedule,
  ScheduleId,
  type SpaceMarkup,
  setMarkup,
  Table,
  TableId,
  TorvelError,
  type ValidationIssue,
  withBoundPaths,
  withMarkup,
} from "@torvel/contracts";
import type { ProjectFiles } from "@torvel/persistence";
import { z } from "zod";
import { opList } from "./catalog-split.ts";
import { unknownKindMessage } from "./suggest.ts";

/** Accepts display labels and aliases for `kind` ("Service", "Select Output", "Move To", ...). */
export const ObjectInput = z.preprocess((raw, ctx) => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return raw;
  const kind = (raw as { kind?: unknown }).kind;
  if (typeof kind !== "string") return raw;
  const resolved = resolveObjectKind(kind);
  if (resolved === null) {
    ctx.addIssue({ code: "custom", message: unknownKindMessage(kind), path: ["kind"] });
    return raw;
  }
  return { ...raw, kind: resolved };
}, ModelObject);

const FieldPath = z.array(z.string().min(1)).min(1).max(16);

export const EditOp = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("add_object"),
      object: ObjectInput,
      placement: Placement.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("update_object"),
      id: ObjectId,
      /** Top-level fields to replace; `null` removes an optional field. `id` and `kind` cannot change. */
      changes: z.record(z.string(), z.json()),
    })
    .strict(),
  z.object({ op: z.literal("remove_object"), id: ObjectId }).strict(),
  z
    .object({
      op: z.literal("connect"),
      from: ObjectId,
      to: ObjectId,
      id: ConnectionId.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("disconnect"),
      id: ConnectionId.optional(),
      from: ObjectId.optional(),
      to: ObjectId.optional(),
    })
    .strict()
    .refine((o) => (o.id !== undefined) !== (o.from !== undefined && o.to !== undefined), {
      message: "disconnect takes either id, or from and to",
    }),
  z
    .object({
      op: z.literal("set_parameter"),
      objectId: ObjectId,
      path: FieldPath,
      value: z.json(),
    })
    .strict(),
  z
    .object({
      op: z.literal("set_layout"),
      objectId: ObjectId,
      placement: Placement.nullable(),
    })
    .strict(),
  z.object({ op: z.literal("add_entity_type"), entityType: EntityType }).strict(),
  z
    .object({
      op: z.literal("set_assumptions"),
      /** Replaces every assumption about this object. */
      objectId: ObjectId,
      assumptions: z.array(Assumption).max(200),
    })
    .strict(),
  z
    .object({
      op: z.literal("set_editor_layout"),
      /** Diagram positions, floor areas and routes the visual editor keeps; null removes them. */
      editor: EditorLayout.nullable(),
    })
    .strict(),
  z.object({ op: z.literal("set_run_settings"), runSettings: RunSettings }).strict(),
  /** Adds the schedule, or replaces the one with its id. */
  z.object({ op: z.literal("set_schedule"), schedule: Schedule }).strict(),
  z.object({ op: z.literal("remove_schedule"), id: ScheduleId }).strict(),
  /** Adds a table, or replaces the one with its id. Large tables come from data.import_table. */
  z.object({ op: z.literal("set_table"), table: Table }).strict(),
  z.object({ op: z.literal("remove_table"), id: TableId }).strict(),
  z
    .object({
      op: z.literal("set_pedestrian_space"),
      /** Walls, areas, sources and counters walkers use; null removes them. */
      space: PedestrianSpace.nullable(),
    })
    .strict(),
  z
    .object({
      op: z.literal("set_road_network"),
      /** Roads, turns, signals, sources, stops and detectors; null removes them. */
      network: RoadNetwork.nullable(),
    })
    .strict(),
  z
    .object({
      op: z.literal("set_markup"),
      /** A level, network, wall, area or underlay; replaces the one with its id (an underlay, its level's). */
      item: MarkupItem,
    })
    .strict(),
  z
    .object({
      op: z.literal("remove_markup"),
      kind: z.enum(MARKUP_KINDS),
      /** The item's id; for an underlay, its level id, or "ground". */
      id: z.string().min(1).max(64),
    })
    .strict(),
]);
export type EditOp = z.infer<typeof EditOp>;

/** One line per op: what catalog.list {name} shows; each op's fields come with {name, op}. */
const OP_SUMMARIES: Record<EditOp["op"], string> = {
  add_object:
    'Adds a model object (kind takes aliases like "Service"), with an optional floor placement.',
  update_object: "Replaces top-level fields of an object; null removes an optional field.",
  remove_object: "Removes an object with its connections and placement.",
  connect: "Connects one object's output to another's input.",
  disconnect: "Removes a connection, by id or by from and to.",
  set_parameter: 'Sets one field of an object by path, e.g. ["capacity"].',
  set_layout: "Places an object on the floor; a null placement removes it.",
  add_entity_type: "Adds an entity type with its attributes.",
  set_assumptions: "Replaces every assumption recorded about one object.",
  set_editor_layout: "Diagram positions, floor areas and routes the visual editor keeps.",
  set_run_settings: "Horizon, warm-up, replications and seeds.",
  set_schedule: "Adds a schedule, or replaces the one with its id.",
  remove_schedule: "Removes a schedule.",
  set_table: "Adds a table, or replaces the one with its id (CSV files: data.import_table).",
  remove_table: "Removes a table.",
  set_pedestrian_space: "Walls, areas, sources and counters walkers use; null removes them.",
  set_road_network: "Roads, turns, signals, sources, stops and detectors; null removes them.",
  set_markup:
    "A level, network, wall, area, belt or floor-plan underlay; replaces the one with its id.",
  remove_markup: "Removes a markup item by kind and id.",
};

export const EditOps = opList(EditOp, OP_SUMMARIES);

type Draft = {
  project: { model: Record<string, unknown[]> } & Record<string, unknown>;
  layout: { objects: Record<string, unknown>; networks: Network[] } & SpaceMarkup &
    Record<string, unknown>;
};

type DraftObject = Record<string, unknown> & { id: string };
type DraftConnection = { id: string; from: string; to: string };

/**
 * Applies a batch of edits to a copy of the project. Either every edit
 * applies and the result parses as a valid project document, or nothing
 * changes and the error lists each problem with its op index. Semantic model
 * issues (unconnected outputs, ...) do not block edits; validation reports them.
 */
export function applyEdits<F extends Pick<ProjectFiles, "project" | "layout">>(
  files: F,
  ops: readonly EditOp[],
): F {
  const draft = JSON.parse(JSON.stringify(files)) as Draft;
  const model = draft.project.model;
  const objects = model.objects as DraftObject[];
  const connections = model.connections as DraftConnection[];
  const issues: ValidationIssue[] = [];
  const problem = (i: number, message: string, objectId?: string) =>
    issues.push({
      severity: "error",
      code: "invalid_connection",
      message: `ops[${i}] (${ops[i]?.op}): ${message}`,
      path: ["ops", i],
      ...(objectId === undefined ? {} : { objectId }),
    });
  const findObject = (id: string) => objects.find((o) => o.id === id);

  ops.forEach((op, i) => {
    try {
      applyOp(op);
    } catch (e) {
      if (!(e instanceof OpError)) throw e;
      problem(i, e.message, e.objectId);
    }
  });
  function applyOp(op: EditOp): void {
    switch (op.op) {
      case "add_object": {
        if (findObject(op.object.id)) throw new OpError(`object "${op.object.id}" already exists`);
        objects.push(JSON.parse(JSON.stringify(op.object)) as DraftObject);
        if (op.placement) draft.layout.objects[op.object.id] = op.placement;
        return;
      }
      case "update_object": {
        const target = findObject(op.id);
        if (!target) throw new OpError(`no object "${op.id}"`, op.id);
        if ("id" in op.changes || "kind" in op.changes) {
          throw new OpError("id and kind cannot be changed; remove and re-add", op.id);
        }
        for (const [key, value] of Object.entries(op.changes)) {
          if (value === null) delete target[key];
          else target[key] = value;
        }
        return;
      }
      case "remove_object": {
        const at = objects.findIndex((o) => o.id === op.id);
        if (at < 0) throw new OpError(`no object "${op.id}"`, op.id);
        objects.splice(at, 1);
        for (let k = connections.length - 1; k >= 0; k--) {
          const c = connections[k];
          if (c && (c.from === op.id || c.to === op.id)) connections.splice(k, 1);
        }
        delete draft.layout.objects[op.id];
        draft.layout.networks = withBoundPaths(
          draft.layout.networks,
          boundPaths(draft.layout).filter((p) => p.transportLink !== op.id),
        );
        return;
      }
      case "connect": {
        if (!findObject(op.from)) throw new OpError(`no object "${op.from}"`, op.from);
        if (!findObject(op.to)) throw new OpError(`no object "${op.to}"`, op.to);
        if (connections.some((c) => c.from === op.from && c.to === op.to)) {
          throw new OpError(`"${op.from}" is already connected to "${op.to}"`);
        }
        const id = op.id ?? uniqueConnectionId(op.from, op.to, connections);
        if (connections.some((c) => c.id === id)) {
          throw new OpError(`connection "${id}" already exists`);
        }
        connections.push({ id, from: op.from, to: op.to });
        return;
      }
      case "disconnect": {
        const at = connections.findIndex((c) =>
          op.id !== undefined ? c.id === op.id : c.from === op.from && c.to === op.to,
        );
        if (at < 0) throw new OpError("no such connection");
        connections.splice(at, 1);
        return;
      }
      case "set_parameter": {
        const target = findObject(op.objectId);
        if (!target) throw new OpError(`no object "${op.objectId}"`, op.objectId);
        if (op.path[0] === "id" || op.path[0] === "kind") {
          throw new OpError("id and kind cannot be changed", op.objectId);
        }
        setPath(target, op.path, op.value);
        return;
      }
      case "set_layout": {
        if (!findObject(op.objectId)) {
          throw new OpError(`no object "${op.objectId}"`, op.objectId);
        }
        if (op.placement === null) delete draft.layout.objects[op.objectId];
        else draft.layout.objects[op.objectId] = op.placement;
        return;
      }
      case "add_entity_type": {
        const types = model.entityTypes as { id: string }[];
        if (types.some((t) => t.id === op.entityType.id)) {
          throw new OpError(`entity type "${op.entityType.id}" already exists`);
        }
        types.push(op.entityType);
        return;
      }
      case "set_assumptions": {
        if (!findObject(op.objectId)) {
          throw new OpError(`no object "${op.objectId}"`, op.objectId);
        }
        const foreign = op.assumptions.find((a) => a.subject?.objectId !== op.objectId);
        if (foreign) {
          throw new OpError(
            `assumption "${foreign.id}" is not about "${op.objectId}"`,
            op.objectId,
          );
        }
        const assumptions = model.assumptions as Assumption[];
        model.assumptions = [
          ...assumptions.filter((a) => a.subject?.objectId !== op.objectId),
          ...op.assumptions,
        ];
        return;
      }
      case "set_editor_layout": {
        if (op.editor === null) delete draft.layout.editor;
        else draft.layout.editor = op.editor;
        return;
      }
      case "set_run_settings": {
        draft.project.runSettings = op.runSettings;
        return;
      }
      case "set_schedule": {
        const schedules = model.schedules as { id: string }[];
        const at = schedules.findIndex((s) => s.id === op.schedule.id);
        if (at === -1) schedules.push(op.schedule);
        else schedules[at] = op.schedule;
        return;
      }
      case "remove_schedule": {
        const schedules = model.schedules as { id: string }[];
        if (!schedules.some((s) => s.id === op.id)) {
          throw new OpError(`no schedule "${op.id}"`);
        }
        model.schedules = schedules.filter((s) => s.id !== op.id);
        return;
      }
      case "set_table": {
        const tables = (model.tables ?? []) as { id: string }[];
        const at = tables.findIndex((t) => t.id === op.table.id);
        if (at === -1) tables.push(op.table);
        else tables[at] = op.table;
        model.tables = tables;
        return;
      }
      case "remove_table": {
        const tables = (model.tables ?? []) as { id: string }[];
        if (!tables.some((t) => t.id === op.id)) throw new OpError(`no table "${op.id}"`);
        const rest = tables.filter((t) => t.id !== op.id);
        if (rest.length === 0) delete model.tables;
        else model.tables = rest;
        return;
      }
      case "set_pedestrian_space":
      case "set_road_network": {
        const key = op.op === "set_pedestrian_space" ? "pedestrians" : "traffic";
        const value = op.op === "set_pedestrian_space" ? op.space : op.network;
        const movement = { ...((draft.layout.movement as Record<string, unknown>) ?? {}) };
        if (value === null) delete movement[key];
        else movement[key] = value;
        if (Object.keys(movement).length === 0) delete draft.layout.movement;
        else draft.layout.movement = movement;
        return;
      }
      case "set_markup": {
        draft.layout = setMarkup(draft.layout, op.item);
        return;
      }
      case "remove_markup": {
        if (!hasMarkup(draft.layout, op.kind, op.id))
          throw new OpError(`no ${op.kind} "${op.id}" in the layout`);
        draft.layout = withMarkup(draft.layout, op.kind, op.id, undefined);
        return;
      }
    }
  }
  if (issues.length > 0) {
    throw new TorvelError("invalid_input", `${issues.length} edit(s) could not apply`, issues);
  }
  const project = Project.safeParse(draft.project);
  const layout = Layout.safeParse(draft.layout);
  if (!project.success || !layout.success) {
    const schema = [
      ...(project.success ? [] : project.error.issues),
      ...(layout.success
        ? []
        : layout.error.issues.map((x) => ({ ...x, path: ["layout", ...x.path] }))),
    ];
    throw new TorvelError(
      "invalid_input",
      `The edits would produce an invalid project: ${schema[0]?.path.join(".")}: ${schema[0]?.message}`,
      schema.map((x) => ({
        severity: "error" as const,
        code: "schema" as const,
        message: `${x.path.join(".")}: ${x.message}`,
        path: x.path.map((p) => (typeof p === "symbol" ? String(p) : p)),
      })),
    );
  }
  return { ...files, project: project.data, layout: layout.data };
}

class OpError extends Error {
  readonly objectId: string | undefined;
  constructor(message: string, objectId?: string) {
    super(message);
    this.objectId = objectId;
  }
}

function uniqueConnectionId(from: string, to: string, existing: readonly DraftConnection[]) {
  const base = `c_${from}_${to}`.slice(0, 58);
  let id = base;
  for (let n = 2; existing.some((c) => c.id === id); n++) id = `${base}_${n}`;
  return id;
}

function setPath(target: Record<string, unknown>, path: readonly string[], value: unknown) {
  let cur = target;
  for (const key of path.slice(0, -1)) {
    const next = cur[key];
    if (typeof next === "object" && next !== null) cur = next as Record<string, unknown>;
    else {
      const created: Record<string, unknown> = {};
      cur[key] = created;
      cur = created;
    }
  }
  const last = path[path.length - 1];
  if (last !== undefined) cur[last] = value;
}
