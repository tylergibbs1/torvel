import type * as C from "@torvel/contracts";
import { canonicalJson, markupEntries, markupEntryId } from "@torvel/contracts";
import type { z } from "zod";
import type { EditOpInput } from "../protocol.ts";
import { keyed, type ServerFiles } from "./shared.ts";

type Json = z.infer<ReturnType<typeof z.json>>;

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

const assumptionsAbout = (files: ServerFiles, id: string) =>
  files.project.model.assumptions.filter((a) => a.subject?.objectId === id);

/**
 * The `model.apply` ops that turn `before` into `after`, in an order the
 * server accepts: connections go before the objects they name are removed,
 * objects exist before they are connected or placed. Empty when nothing changed.
 * Schedules and tables are added or replaced before any object names them and removed last. Other
 * project-level fields (scenarios, settings) are never touched.
 */
export function diffToOps(before: ServerFiles, after: ServerFiles): EditOpInput[] {
  const ops: EditOpInput[] = [];
  const b = before.project.model;
  const a = after.project.model;
  const beforeObjects = new Map(b.objects.map((o) => [o.id as string, o]));
  const afterObjects = new Map(a.objects.map((o) => [o.id as string, o]));
  const beforeConns = new Map(b.connections.map((c) => [c.id as string, c]));
  const afterConns = new Map(a.connections.map((c) => [c.id as string, c]));

  for (const s of a.schedules) {
    if (
      !same(
        b.schedules.find((x) => x.id === s.id),
        s,
      )
    )
      ops.push({ op: "set_schedule", schedule: s });
  }
  for (const t of a.tables ?? []) {
    if (
      !same(
        b.tables?.find((x) => x.id === t.id),
        t,
      )
    )
      ops.push({ op: "set_table", table: t });
  }
  for (const t of a.entityTypes) {
    if (!b.entityTypes.some((x) => x.id === t.id))
      ops.push({ op: "add_entity_type", entityType: t });
  }
  for (const [id, c] of beforeConns) {
    const next = afterConns.get(id);
    if (!next || next.from !== c.from || next.to !== c.to) ops.push({ op: "disconnect", id });
  }

  const replaced = (id: string) => {
    const o = beforeObjects.get(id);
    const n = afterObjects.get(id);
    return o !== undefined && n !== undefined && o.kind !== n.kind;
  };
  for (const [id] of beforeObjects) {
    if (afterObjects.has(id) && !replaced(id)) continue;
    if (assumptionsAbout(before, id).length > 0) {
      ops.push({ op: "set_assumptions", objectId: id, assumptions: [] });
    }
    ops.push({ op: "remove_object", id });
  }
  const placed = new Set<string>();
  for (const [id, o] of afterObjects) {
    const old = beforeObjects.get(id);
    if (old === undefined || replaced(id)) {
      const placement = keyed(after.layout.objects)[id];
      ops.push({ op: "add_object", object: o, ...(placement ? { placement } : {}) });
      placed.add(id);
      continue;
    }
    const changes = objectChanges(old, o);
    if (Object.keys(changes).length > 0) ops.push({ op: "update_object", id, changes });
  }
  for (const [id, c] of afterConns) {
    const old = beforeConns.get(id);
    if (!old || old.from !== c.from || old.to !== c.to) {
      ops.push({ op: "connect", from: c.from, to: c.to, id });
    }
  }
  for (const id of afterObjects.keys()) {
    if (placed.has(id)) continue;
    const p = keyed(after.layout.objects)[id];
    if (!same(p, keyed(before.layout.objects)[id])) {
      ops.push({ op: "set_layout", objectId: id, placement: p ?? null });
    }
  }
  for (const id of afterObjects.keys()) {
    const next = assumptionsAbout(after, id);
    if (!same(assumptionsAbout(before, id), next)) {
      ops.push({ op: "set_assumptions", objectId: id, assumptions: next });
    }
  }
  const was = before.layout.movement;
  const now = after.layout.movement;
  if (!same(was?.pedestrians, now?.pedestrians))
    ops.push({ op: "set_pedestrian_space", space: now?.pedestrians ?? null });
  if (!same(was?.traffic, now?.traffic))
    ops.push({ op: "set_road_network", network: now?.traffic ?? null });
  ops.push(...markupOps(before.layout, after.layout));
  if (!same(before.layout.editor, after.layout.editor)) {
    ops.push({ op: "set_editor_layout", editor: after.layout.editor ?? null });
  }
  for (const s of b.schedules) {
    if (!a.schedules.some((x) => x.id === s.id)) ops.push({ op: "remove_schedule", id: s.id });
  }
  for (const t of b.tables ?? []) {
    if (!a.tables?.some((x) => x.id === t.id)) ops.push({ op: "remove_table", id: t.id });
  }
  return ops;
}

/** Top-level fields that differ; a field the new object lacks is sent as null (removed). */
function objectChanges(before: C.ModelObject, after: C.ModelObject): Record<string, Json> {
  const b = before as unknown as Record<string, Json>;
  const a = after as unknown as Record<string, Json>;
  const out: Record<string, Json> = {};
  for (const key of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (key === "id" || key === "kind") continue;
    const next = a[key];
    if (!same(b[key], next)) out[key] = next === undefined ? null : next;
  }
  return out;
}

/** Levels, networks, walls, areas and underlays that changed: removed ones, then the rest set. */
function markupOps(before: C.Layout, after: C.Layout): EditOpInput[] {
  const was = new Map(markupEntries(before));
  const now = new Map(markupEntries(after));
  const ops: EditOpInput[] = [];
  for (const id of was.keys()) {
    const entry = markupEntryId(id);
    if (entry && !now.has(id)) ops.push({ op: "remove_markup", kind: entry.kind, id: entry.key });
  }
  for (const [id, value] of now) {
    const entry = markupEntryId(id);
    if (entry && !same(was.get(id), value))
      ops.push({
        op: "set_markup",
        item: { kind: entry.kind, [entry.kind]: value } as C.MarkupItem,
      });
  }
  return ops;
}
