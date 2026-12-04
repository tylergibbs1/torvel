import type { Layout, Model, ObjectId } from "@torvel/contracts";
import { PathNetwork, spotOf } from "./path-network.ts";

/** Metres between a moving pool's sites: `sites[0]` is home, the rest the objects that take it. */
export interface WalkDistances {
  readonly sites: readonly ObjectId[];
  readonly metres: readonly (readonly number[])[];
}

/** The Services and Seizes that take `pool`, in model order: where its units go to work. */
export function takersOf(model: Model, pool: string): ObjectId[] {
  return model.objects.flatMap((o) => {
    switch (o.kind) {
      case "processor":
        return o.resources.some((r) => r.pool === pool) ? [o.id] : [];
      case "seize":
        return o.resourceSets.some((set) => set.some((n) => n.pool === pool)) ? [o.id] : [];
      default:
        return [];
    }
  });
}

/**
 * Walking distances for every pool with movement whose sites all have a
 * placement: the shortest way along the drawn layout paths, or the straight
 * line centre to centre where no path joins two sites. Validation reports the
 * pools left out.
 */
export function walkDistances(
  model: Model,
  layout: Layout | undefined,
): ReadonlyMap<string, WalkDistances> {
  const out = new Map<string, WalkDistances>();
  const network = new PathNetwork(layout?.paths ?? []);
  for (const pool of model.objects) {
    if (pool.kind !== "resourcePool" || pool.movement === undefined) continue;
    const home = pool.movement.home;
    const sites = [home, ...takersOf(model, pool.id).filter((s) => s !== home)];
    const points = sites.map((s) => layout?.objects[s]);
    const placed = points.flatMap((p) => (p === undefined ? [] : [spotOf(p)]));
    if (placed.length < points.length) continue;
    out.set(pool.id, {
      sites,
      metres: placed.map((a, i) => placed.map((b, j) => (i === j ? 0 : network.walk(a, b)))),
    });
  }
  return out;
}
