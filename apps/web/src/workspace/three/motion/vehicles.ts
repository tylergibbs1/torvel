import type { MotionStore } from "@torvel/contracts";
import { fleetMover, type Mover, type Spot } from "@torvel/model";
import { elevationOf, footprintSpot, routerOf } from "../../../data/space.ts";
import type { ModelDocument } from "../../../data/types.ts";
import { along, type Way, type WayPoint, wayOf } from "./walk-way.ts";

/**
 * Where fleet vehicles are at the playhead, from their walks in the motion log: on the way,
 * standing where their last drive ended (part-way along when stopped at a zone), or at home
 * before their first drive. Floor metres (x across, y down the plan), height in metres.
 */

/** A fleet vehicle as drawn: a low body, longer than it is wide, metres. */
export const FLEET_VEHICLE = { long: 1.8, wide: 1, high: 1.2 } as const;

/**
 * The way `pool`'s movers take between two places, as the engine timed it: the same router
 * question (model/space/router.ts) for the same mover. Null if there is none.
 */
export type Ways = (pool: string, from: string, to: string) => Way | null;

export function waysOf(doc: ModelDocument): Ways {
  const router = routerOf(doc);
  const spot = (id: string): Spot | null => {
    const fp = doc.layout.footprints[id as keyof typeof doc.layout.footprints];
    return fp ? footprintSpot(fp) : null;
  };
  const moverOf = (pool: string): Mover => {
    const b = doc.blocks[pool as keyof typeof doc.blocks];
    return b?.kind === "fleet" ? fleetMover(b.guidance) : "walker";
  };
  const known = new Map<string, Way | null>();
  return (pool, from, to) => {
    const mover = moverOf(pool);
    const key = `${mover} ${from} ${to}`;
    if (!known.has(key)) {
      const a = spot(from);
      const b = spot(to);
      const route = a && b ? router.way(mover, a, b) : null;
      known.set(
        key,
        route
          ? wayOf(route.points.map((p) => ({ ...p, z: elevationOf(doc.space.levels, p.level) })))
          : null,
      );
    }
    return known.get(key) ?? null;
  };
}

/** A point on the floor, its height, the heading (radians, floor x towards y) and whether stopped at a zone. */
export interface VehiclePose extends WayPoint {
  readonly yaw: number;
  readonly waiting: boolean;
}

/** Heading `share` of the way along, from a step behind to a step ahead. */
function headingAt(way: Way, share: number): number {
  const a = along(way, Math.max(0, share - 0.01));
  const b = along(way, Math.min(1, share + 0.01));
  return b.x === a.x && b.y === a.y ? 0 : Math.atan2(b.y - a.y, b.x - a.x);
}

/** Vehicle `unit` of fleet `fleet` at `t`; at home before its first drive; null without a way. */
export function vehiclePose(
  doc: ModelDocument,
  walks: MotionStore["walks"],
  ways: Ways,
  fleet: string,
  unit: number,
  t: number,
): VehiclePose | null {
  const at = walks.vehicle(fleet, unit, t);
  if (at === null) {
    const fp = doc.layout.footprints[fleet as keyof typeof doc.layout.footprints];
    if (!fp) return null;
    return { x: fp.x, y: fp.y, z: elevationOf(doc.space.levels, fp.level), yaw: 0, waiting: false };
  }
  const way = ways(fleet, at.from, at.to);
  if (!way) return null;
  const p = along(way, at.progress);
  const back = at.moving && walkingBack(walks, fleet, unit, t);
  const yaw = headingAt(way, at.progress) + (back ? Math.PI : 0);
  return { ...p, yaw, waiting: at.waiting };
}

/** Whether the vehicle drives its way backwards at `t` (turning round to a new pickup). */
function walkingBack(walks: MotionStore["walks"], fleet: string, unit: number, t: number) {
  const a = walks.vehicle(fleet, unit, t);
  const b = walks.vehicle(fleet, unit, t + 1);
  return a !== null && b !== null && a.from === b.from && a.to === b.to && b.progress < a.progress;
}
