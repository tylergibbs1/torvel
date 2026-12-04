import { type Layout, type Model, polylineLength, type ValidationIssue } from "@torvel/contracts";
import { error, warning } from "../issues.ts";
import { resolveTravel } from "../paths.ts";
import { distributionTicks, travelTicks } from "../ticks.ts";
import { type FamilyCheck, type FamilyCheckInput, type FamilyDurations, label } from "./shared.ts";

// Checks of the space family (packages/contracts/src/objects/space.ts).

export const SPACE_DURATIONS: FamilyDurations<"space"> = {
  transportLink: (o, lengths) => {
    // A missing path is reported by pathIssues.
    const travel = resolveTravel(o.travel, lengths);
    return travel ? [{ field: "travel", ticks: travelTicks(travel) }] : [];
  },
  storage: (o) => (o.dwell ? [{ field: "dwell", ticks: distributionTicks(o.dwell) }] : []),
};

/** Every path a Move To follows exists in the layout and is drawn for that link. */
export function pathIssues(model: Model, layout: Layout | undefined): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const o of model.objects) {
    if (o.kind !== "transportLink" || o.travel.kind !== "path") continue;
    const id = o.travel.path;
    const path = layout?.paths.find((p) => p.id === id);
    if (!path) {
      issues.push(
        error(
          "missing_path",
          layout
            ? `${label(o)} follows path "${id}", which is not in the layout`
            : `${label(o)} follows path "${id}" but no layout was given`,
          { objectId: o.id },
        ),
      );
    } else if (path.transportLink !== o.id) {
      issues.push(
        error(
          "missing_path",
          `${label(o)} follows path "${id}", which is drawn for "${path.transportLink}"`,
          { objectId: o.id },
        ),
      );
    }
  }
  return issues;
}

/** Layout entries name model objects, and paths are bound to Move To objects of the same length. */
function layoutIssues(model: Model, { layout }: FamilyCheckInput): ValidationIssue[] {
  if (layout === undefined) return [];
  const issues: ValidationIssue[] = [];
  const byId = new Map(model.objects.map((o) => [o.id as string, o]));
  for (const id of Object.keys(layout.objects)) {
    if (!byId.has(id))
      issues.push(
        warning("layout_mismatch", `Layout places unknown object "${id}"`, { objectId: id }),
      );
  }
  for (const p of layout.paths) {
    const link = byId.get(p.transportLink);
    if (link?.kind !== "transportLink") {
      issues.push(
        error(
          "unknown_reference",
          `Layout path "${p.id}" is bound to "${p.transportLink}", which is not a transport link`,
          { objectId: p.transportLink },
        ),
      );
      continue;
    }
    if (link.travel.kind !== "distance") continue;
    const modelMetres =
      link.travel.distance.value * (link.travel.distance.unit === "mm" ? 0.001 : 1);
    const drawn = polylineLength(p.points);
    if (Math.abs(drawn - modelMetres) > 0.01 * modelMetres) {
      issues.push(
        warning(
          "layout_mismatch",
          `Path "${p.id}" is ${drawn.toFixed(2)} m long but ${label(link)} uses ${modelMetres.toFixed(2)} m; travel time follows the model value`,
          { objectId: link.id },
        ),
      );
    }
  }
  return issues;
}

export const SPACE_CHECKS: readonly FamilyCheck[] = [layoutIssues];
