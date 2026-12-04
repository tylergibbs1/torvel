import { type Layout, type Model, type ObjectId, polylineLength } from "@torvel/contracts";

/** Metres between a moving pool's sites: `sites[0]` is home, the rest the Services that take it. */
export interface WalkDistances {
  readonly sites: readonly ObjectId[];
  readonly metres: readonly (readonly number[])[];
}

/** The Services that take `pool`, in model order. */
export function servicesOf(model: Model, pool: string): ObjectId[] {
  return model.objects.flatMap((o) =>
    o.kind === "processor" && o.resources.some((r) => r.pool === pool) ? [o.id] : [],
  );
}

/**
 * Straight-line distances across the floor plan, centre to centre, for every
 * pool with movement whose sites all have a placement. Validation reports the
 * pools left out.
 */
export function walkDistances(
  model: Model,
  layout: Layout | undefined,
): ReadonlyMap<string, WalkDistances> {
  const out = new Map<string, WalkDistances>();
  for (const pool of model.objects) {
    if (pool.kind !== "resourcePool" || pool.movement === undefined) continue;
    const home = pool.movement.home;
    const sites = [home, ...servicesOf(model, pool.id).filter((s) => s !== home)];
    const points = sites.map((s) => layout?.objects[s]);
    const placed = points.flatMap((p) => (p === undefined ? [] : [p]));
    if (placed.length < points.length) continue;
    out.set(pool.id, {
      sites,
      metres: placed.map((a) => placed.map((b) => polylineLength([a, b]))),
    });
  }
  return out;
}
