import type { Layout, Model, ObjectId } from "@torvel/contracts";
import { mps } from "./graph.ts";
import { cappedSeconds } from "./route.ts";
import { Router, spotOf } from "./router.ts";

/**
 * Walks between a moving pool's sites: `sites[0]` is home, the rest the objects that take
 * it. `seconds` is there only when a speed limit or a lift on some route makes a walk take
 * other than metres over the pool's speed; the model hash covers all of it.
 */
export interface WalkDistances {
  readonly sites: readonly ObjectId[];
  readonly metres: readonly (readonly number[])[];
  readonly seconds?: readonly (readonly number[])[];
}

export interface Walks {
  readonly byPool: ReadonlyMap<string, WalkDistances>;
  /** Pools with two sites on different levels that no network joins, with the first such pair. */
  readonly unjoined: ReadonlyMap<string, readonly [ObjectId, ObjectId]>;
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
 * Walks for every pool with movement whose sites all have a placement, routed by `Router`:
 * along the networks where they join two sites, else around walls on the floor. Validation
 * reports the pools left out.
 */
export function walkDistances(model: Model, layout: Layout | undefined): Walks {
  const byPool = new Map<string, WalkDistances>();
  const unjoined = new Map<string, readonly [ObjectId, ObjectId]>();
  const router = layout ? new Router(layout) : null;
  for (const pool of model.objects) {
    if (pool.kind !== "resourcePool" || pool.movement === undefined) continue;
    const home = pool.movement.home;
    const sites = [home, ...takersOf(model, pool.id).filter((s) => s !== home)];
    const points = sites.map((s) => layout?.objects[s]);
    const placed = points.flatMap((p) => (p === undefined ? [] : [spotOf(p)]));
    if (placed.length < points.length || router === null) continue;
    const speed = mps(pool.movement.speed);
    const metres: number[][] = [];
    const seconds: number[][] = [];
    let capped = false;
    let missing: readonly [ObjectId, ObjectId] | null = null;
    placed.forEach((a, i) => {
      const row: number[] = [];
      const secs: number[] = [];
      placed.forEach((b, j) => {
        const route = i === j ? null : router.way("walker", a, b);
        if (i !== j && route === null) missing ??= [sites[i] as ObjectId, sites[j] as ObjectId];
        const m = route?.metres ?? 0;
        const s = route ? cappedSeconds(route.pieces, speed) : null;
        if (s !== null) capped = true;
        row.push(m);
        secs.push(s ?? m / speed);
      });
      metres.push(row);
      seconds.push(secs);
    });
    if (missing) unjoined.set(pool.id, missing);
    else byPool.set(pool.id, capped ? { sites, metres, seconds } : { sites, metres });
  }
  return { byPool, unjoined };
}
