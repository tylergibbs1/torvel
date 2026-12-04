import type { FloorLayout } from "../../data/types.ts";
import { floorToWorld, type Vec3 } from "./framing.ts";

/** Metres between a footprint's edge and its pending outline: outside the selection outline. */
export const PENDING_PAD = 0.25;
/** Height above the floor, clear of the floor slab and area outlines. */
const LIFT = 0.02;

export interface PendingRing {
  readonly id: string;
  /** Closed world-space loop (first point repeated last), turned with the machine. */
  readonly points: readonly Vec3[];
}

/**
 * Footprint outlines for blocks a waiting agent proposal would change (UI-ARCHITECTURE §10.3).
 * `ids` comes from `usePendingBlockIds()`; blocks without a footprint have nothing to outline.
 */
export function pendingRings(
  layout: Pick<FloorLayout, "width" | "depth" | "footprints">,
  ids: ReadonlySet<string>,
): PendingRing[] {
  const out: PendingRing[] = [];
  for (const id of ids) {
    const fp = layout.footprints[id];
    if (!fp) continue;
    const [cx, , cz] = floorToWorld(layout, fp);
    const hw = fp.w / 2 + PENDING_PAD;
    const hd = fp.d / 2 + PENDING_PAD;
    // Same turn as the machine's group (rotation-y = -rotation°).
    const t = (fp.rotation * Math.PI) / 180;
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    const corner = (x: number, z: number): Vec3 => [
      cx + x * cos - z * sin,
      LIFT,
      cz + x * sin + z * cos,
    ];
    const first = corner(-hw, -hd);
    out.push({ id, points: [first, corner(hw, -hd), corner(hw, hd), corner(-hw, hd), first] });
  }
  return out;
}
