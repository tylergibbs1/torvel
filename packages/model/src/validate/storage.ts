import type { Model, ValidationIssue } from "@torvel/contracts";
import { error } from "../issues.ts";
import {
  MAX_RACK_SLOTS,
  metres,
  resolveStoragePlaces,
  type StorageProblem,
  slotCount,
} from "../storage/geometry.ts";
import { type OrderProblem, orderLines } from "../storage/orders.ts";
import { durationTicks } from "../ticks.ts";
import type { FamilyCheck, FamilyCheckInput, FamilyDurations } from "./shared.ts";

// Checks of the storage family (packages/contracts/src/objects/storage.ts).

const computed = (field: string) => ({ field, ticks: "computed" as const });
const constant = (field: string, d: Parameters<typeof durationTicks>[0]) => {
  const ticks = durationTicks(d);
  return { field, ticks: ticks === null ? null : { kind: "constant" as const, ticks } };
};

export const STORAGE_DURATIONS: FamilyDurations<"storage"> = {
  // Every job travels to a slot, a pick, a pickup or a level; never assume it is instant.
  rack: (o) => [computed("trip"), constant("handling.handleTime", o.handling.handleTime)],
  pickTour: (o) => [
    computed("tour"),
    constant("pickTime", o.pickTime),
    constant("setupTime", o.setupTime),
  ],
  crane: () => [computed("travel")],
  lift: (o) => [computed("travel"), constant("doorTime", o.doorTime)],
};

const storageError = (objectId: string, message: string, path?: (string | number)[]) =>
  error("invalid_storage", message, { objectId, ...(path ? { path } : {}) });

function orderIssue(id: string, p: OrderProblem): ValidationIssue {
  const name = `pickTour "${id}"`;
  switch (p.kind) {
    case "rack":
      return error("unknown_reference", `${name} picks on "${p.rack}", which is not a rack`, {
        objectId: id,
        path: ["rack"],
      });
    case "table":
      return error(
        "unknown_reference",
        `${name} reads order lines from unknown table "${p.table}"`,
        {
          objectId: id,
          path: ["lines", "table"],
        },
      );
    case "column":
      return storageError(id, `${name}: column "${p.column}" must be ${p.needs}`, ["lines"]);
    case "place":
      return storageError(
        id,
        `${name}: row ${p.row} of its table names ${p.what} outside 1..${p.max} of the rack`,
        ["lines", p.what],
      );
  }
}

function placeIssue(id: string, kind: string, p: StorageProblem): ValidationIssue {
  const name = `${kind} "${id}"`;
  switch (p.kind) {
    case "ends":
      return storageError(
        id,
        `${name} needs at least one object feeding it and exactly one it feeds (it has ${p.inputs} and ${p.outputs})`,
      );
    case "unplaced":
      return storageError(id, `${name} needs "${p.object}" placed on the floor plan`);
    case "rotation":
      return storageError(
        id,
        `${name} must be placed square: its rotation ${p.rotation}° is not a multiple of 90°`,
      );
  }
}

/** Each type that defines `attribute` must give it type `type`, and at least one must. */
function attributeIssues(
  model: Model,
  id: string,
  attribute: string,
  type: "number" | "string",
  path: (string | number)[],
): ValidationIssue[] {
  const defs = model.entityTypes.flatMap((t) => {
    const def = t.attributes[attribute];
    return def === undefined ? [] : [{ type: t.id, def }];
  });
  if (defs.length === 0)
    return [
      error("attribute_mismatch", `"${id}" reads "${attribute}", which no entity type defines`, {
        objectId: id,
        path,
      }),
    ];
  return defs
    .filter((d) => d.def.type !== type)
    .map((d) =>
      error(
        "attribute_mismatch",
        `"${id}" reads "${attribute}" as ${type === "number" ? "a number" : "text"}, but entity type "${d.type}" defines it as ${d.def.type}`,
        { objectId: id, path },
      ),
    );
}

function storageIssues(model: Model, { graph, layout }: FamilyCheckInput): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const places = resolveStoragePlaces(model, layout, graph);
  for (const o of model.objects) {
    switch (o.kind) {
      case "rack": {
        const n = slotCount(o.structure);
        if (n > MAX_RACK_SLOTS)
          issues.push(
            storageError(o.id, `rack "${o.id}" has ${n} slots; at most ${MAX_RACK_SLOTS}`, [
              "structure",
            ]),
          );
        if (o.putAway.kind === "class" || o.putAway.kind === "zone")
          issues.push(
            ...attributeIssues(model, o.id, o.putAway.attribute, "string", [
              "putAway",
              "attribute",
            ]),
          );
        if (o.pick.kind === "attribute")
          issues.push(...attributeIssues(model, o.id, o.pick.attribute, "number", ["pick"]));
        break;
      }
      case "pickTour": {
        const read = orderLines(model, o);
        if (!read.ok) {
          issues.push(orderIssue(o.id, read.problem));
          break;
        }
        const type = read.lines.numericKeys ? "number" : "string";
        issues.push(...attributeIssues(model, o.id, o.orderAttribute, type, ["orderAttribute"]));
        break;
      }
      case "crane":
      case "lift": {
        if (layout === undefined) {
          issues.push(
            storageError(o.id, `${o.kind} "${o.id}" needs a floor plan: it serves placed objects`),
          );
          break;
        }
        const r = places.get(o.id);
        if (r && !r.ok) {
          issues.push(placeIssue(o.id, o.kind, r.problem));
          break;
        }
        if (o.kind === "crane" && r?.ok && "crane" in r && o.cranes === 2) {
          const c = metres(o.clearance);
          const w = r.crane.runway;
          const drop = r.crane.drop.u;
          for (const p of r.crane.pickups) {
            const hi = Math.max(p.u, drop);
            const lo = Math.min(p.u, drop);
            if (hi <= w - c || lo >= c) continue;
            issues.push(
              storageError(
                o.id,
                `crane "${o.id}": no crane reaches both "${p.from}" and the drop with ${c} m clearance on a ${w} m runway`,
                ["clearance"],
              ),
            );
          }
        }
        break;
      }
      default:
        break;
    }
  }
  return issues;
}

export const STORAGE_CHECKS: readonly FamilyCheck[] = [storageIssues];
