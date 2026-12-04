import type { Layout, Model, ValidationIssue } from "@torvel/contracts";
import { error } from "../issues.ts";
import { takersOf, walkDistances } from "../space/index.ts";
import { travelTicks } from "../ticks.ts";
import type { FamilyDurations } from "./shared.ts";

// Checks of the resources family (packages/contracts/src/objects/resources.ts).

export const RESOURCES_DURATIONS: FamilyDurations<"resources"> = {
  resourcePool: () => [],
  seize: () => [],
  release: () => [],
};

/**
 * Pools with movement: home exists, and home and every Service and Seize that
 * takes them stand on the floor plan at a walk the engine can time.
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
    const unplaced = [home, ...takersOf(model, pool.id)].filter((s) => !layout?.objects[s]);
    for (const site of new Set(unplaced))
      issues.push(
        error("moving_resource", `${name} needs "${site}" placed on the floor plan to walk there`, {
          objectId: pool.id,
          path: ["movement"],
        }),
      );
    const apart = walks.unjoined.get(pool.id);
    if (apart)
      issues.push(
        error(
          "no_route",
          `${name} cannot walk between "${apart[0]}" and "${apart[1]}": they stand on different levels and no network joins them; draw a lift or ramp between the levels`,
          { objectId: pool.id, path: ["movement"] },
        ),
      );
    const longest = Math.max(0, ...(walks.byPool.get(pool.id)?.metres.flat() ?? []));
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
