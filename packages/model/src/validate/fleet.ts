import type { Model, ValidationIssue } from "@torvel/contracts";
import { type FleetProblem, resolveFleetRoutes, transportsOf } from "../fleet/routes.ts";
import { error, warning } from "../issues.ts";
import { distributionTicks } from "../ticks.ts";
import type { FamilyCheck, FamilyCheckInput, FamilyDurations } from "./shared.ts";

// Checks of the fleet family (packages/contracts/src/objects/fleet.ts).

export const FLEET_DURATIONS: FamilyDurations<"fleet"> = {
  fleet: () => [],
  fleetTransport: (o) => [
    // A drive between two places always takes time; never assume a loop through it is instant.
    { field: "drive", ticks: "computed" },
    ...(o.loadTime ? [{ field: "loadTime", ticks: distributionTicks(o.loadTime) }] : []),
    ...(o.unloadTime ? [{ field: "unloadTime", ticks: distributionTicks(o.unloadTime) }] : []),
  ],
};

function problemIssue(fleet: string, p: FleetProblem): ValidationIssue {
  const name = `fleet "${fleet}"`;
  switch (p.kind) {
    case "ends":
      return error(
        "invalid_fleet",
        `fleetTransport "${p.transport}" needs one object feeding it and one it feeds, where vehicles pick up and drop off (it has ${p.inputs} and ${p.outputs})`,
        { objectId: p.transport },
      );
    case "unplaced":
      return error(
        "invalid_fleet",
        `${name} needs "${p.object}" placed on the floor plan for its vehicles to drive there`,
        { objectId: fleet },
      );
    case "noRoute":
      return error(
        "no_route",
        `The vehicles of ${name} have no way between "${p.from}" and "${p.to}": draw a network between them (network guidance), or place them on one level (free guidance)`,
        { objectId: fleet, path: ["guidance"] },
      );
  }
}

/** Every Fleet Transport names a fleet; every fleet can drive between its places. */
function fleetIssues(model: Model, { graph, layout }: FamilyCheckInput): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const kinds = new Map(model.objects.map((o) => [o.id as string, o.kind]));
  for (const o of model.objects) {
    if (o.kind !== "fleetTransport" || kinds.get(o.fleet) === "fleet") continue;
    issues.push(
      error(
        "unknown_reference",
        `fleetTransport "${o.id}" uses fleet "${o.fleet}", which is not a fleet in the model`,
        { objectId: o.id, path: ["fleet"] },
      ),
    );
  }
  const routes = resolveFleetRoutes(model, layout, graph);
  for (const fleet of model.objects) {
    if (fleet.kind !== "fleet") continue;
    if (transportsOf(model, fleet.id).length === 0)
      issues.push(
        warning("unused", `fleet "${fleet.id}" carries nothing: no Fleet Transport uses it`, {
          objectId: fleet.id,
        }),
      );
    if (layout === undefined) {
      issues.push(
        error(
          "invalid_fleet",
          `fleet "${fleet.id}" needs a floor plan: its vehicles drive between placed objects`,
          { objectId: fleet.id },
        ),
      );
      continue;
    }
    const r = routes.get(fleet.id);
    if (r && !r.ok) issues.push(problemIssue(fleet.id, r.problem));
    if (fleet.dispatch.kind === "priority") {
      const attribute = fleet.dispatch.priority.attribute;
      for (const t of model.entityTypes)
        if (t.attributes[attribute]?.type !== "number")
          issues.push(
            error(
              "attribute_mismatch",
              `fleet "${fleet.id}" dispatches by "${attribute}", which entity type "${t.id}" lacks as a number attribute`,
              { objectId: fleet.id, path: ["dispatch", "priority", "attribute"] },
            ),
          );
    }
  }
  return issues;
}

export const FLEET_CHECKS: readonly FamilyCheck[] = [fleetIssues];
