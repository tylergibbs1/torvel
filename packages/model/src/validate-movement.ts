import type { Layout, Model, ValidationIssue } from "@torvel/contracts";
import { error } from "./issues.ts";
import { travelTicks } from "./ticks.ts";
import { servicesOf, walkDistances } from "./walks.ts";

/**
 * Pools with movement: home exists, only Services take them, and home and
 * every such Service stand on the floor plan at a walk the engine can time.
 */
export function movementIssues(model: Model, layout: Layout | undefined): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const ids = new Set(model.objects.map((o) => o.id as string));
  const walks = walkDistances(model, layout);
  for (const pool of model.objects) {
    if (pool.kind !== "resourcePool" || pool.movement === undefined) continue;
    const name = `resourcePool "${pool.id}"`;
    const { home, speed } = pool.movement;
    if (!ids.has(home)) {
      issues.push(
        error("unknown_reference", `${name} has home "${home}", which is not in the model`, {
          objectId: pool.id,
          path: ["movement", "home"],
        }),
      );
      continue;
    }
    for (const o of model.objects) {
      const seizes =
        o.kind === "seize" && o.resourceSets.some((set) => set.some((n) => n.pool === pool.id));
      if (seizes)
        issues.push(
          error(
            "moving_resource",
            `seize "${o.id}" takes ${name}, whose units walk; only Services can take walking units`,
            { objectId: o.id },
          ),
        );
    }
    const unplaced = [home, ...servicesOf(model, pool.id)].filter((s) => !layout?.objects[s]);
    for (const site of new Set(unplaced))
      issues.push(
        error("moving_resource", `${name} needs "${site}" placed on the floor plan to walk there`, {
          objectId: pool.id,
          path: ["movement"],
        }),
      );
    const longest = Math.max(0, ...(walks.get(pool.id)?.metres.flat() ?? []));
    if (travelTicks({ kind: "distance", distance: { value: longest, unit: "m" }, speed }) === null)
      issues.push(
        error(
          "unrepresentable_duration",
          `${name} takes too long to walk ${longest.toFixed(1)} m at its speed`,
          { objectId: pool.id, path: ["movement", "speed"] },
        ),
      );
  }
  return issues;
}
