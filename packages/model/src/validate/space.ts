import {
  boundPaths,
  type Layout,
  type Model,
  polylineLength,
  type ValidationIssue,
} from "@torvel/contracts";
import { error, warning } from "../issues.ts";
import { intersectsWall, resolveTravel, type TravelProblem, type Travels } from "../space/index.ts";
import { distributionTicks, travelTicks } from "../ticks.ts";
import { type FamilyCheck, type FamilyCheckInput, type FamilyDurations, label } from "./shared.ts";

// Checks of the space family (packages/contracts/src/objects/space.ts).

export const SPACE_DURATIONS: FamilyDurations<"space"> = {
  transportLink: (o, travels) => {
    // Unresolved travel is reported by travelIssues.
    const travel = resolveTravel(o, travels);
    return travel ? [{ field: "travel", ticks: travelTicks(travel) }] : [];
  },
  storage: (o) => (o.dwell ? [{ field: "dwell", ticks: distributionTicks(o.dwell) }] : []),
};

function problemText(name: string, p: TravelProblem): string {
  switch (p.kind) {
    case "noLayout":
      return p.path === null
        ? `${name} travels along the network but no layout was given`
        : `${name} follows path "${p.path}" but no layout was given`;
    case "noPath":
      return `${name} follows path "${p.path}", which is not in the layout`;
    case "otherLink":
      return `${name} follows path "${p.path}", which is drawn for "${p.link}"`;
    case "ends":
      return `${name} travels along the network, so it needs one object feeding it and one it feeds (it has ${p.inputs} and ${p.outputs})`;
    case "unplaced":
      return `${name} travels along the network from or to "${p.object}", which is not placed on the floor plan`;
    case "noRoute":
      return `No network joins "${p.from}" to "${p.to}" for ${name}; draw a network between them, or connect their levels with a lift or ramp`;
  }
}

/** Every Move To that follows a path or the networks can be timed. */
export function travelIssues(model: Model, travels: Travels): ValidationIssue[] {
  return model.objects.flatMap((o) => {
    const r = travels.get(o.id);
    if (!r || r.ok) return [];
    const code = r.problem.kind === "noRoute" ? "no_route" : "missing_path";
    return [error(code, problemText(label(o), r.problem), { objectId: o.id, path: ["travel"] })];
  });
}

/**
 * Layout entries name model objects, paths are bound to Move To objects of the same length,
 * and network segments do not run through walls.
 */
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
  for (const p of boundPaths(layout)) {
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
  return [...issues, ...wallCrossings(layout)];
}

/** A segment drawn through a wall is walked through it: likely a missing door. */
function wallCrossings(layout: Layout): ValidationIssue[] {
  return layout.networks.flatMap((n) =>
    n.segments.flatMap((s) => {
      const wall = intersectsWall(layout, n, s);
      return wall === null
        ? []
        : [
            warning(
              "layout_mismatch",
              `Segment "${s.id}" of network "${n.name || n.id}" runs through wall "${wall}"; movers pass through it as drawn`,
            ),
          ];
    }),
  );
}

export const SPACE_CHECKS: readonly FamilyCheck[] = [layoutIssues];
