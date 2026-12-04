import { placeTracksAt, type TrackLog } from "@torvel/contracts";
import * as THREE from "three";
import type { ToWorld } from "./mesh.ts";

export const WALKER = { radius: 0.22, high: 1.7 } as const;
export const VEHICLE = { length: 4.5, wide: 1.8, high: 1.5 } as const;

/** Look-backs for a vehicle's heading, ms: a short one, and a long one for a vehicle that is waiting. */
const HEADING_MS = [300, 5000] as const;

/** Most rows in any one frame of a log: the instance count it needs. */
export function widest(log: TrackLog | undefined): number {
  if (!log) return 0;
  let most = 0;
  for (let k = 0; k + 1 < log.frameStart.length; k++)
    most = Math.max(most, (log.frameStart[k + 1] ?? 0) - (log.frameStart[k] ?? 0));
  return most;
}

const o = new THREE.Object3D();

/**
 * Puts one instance of `mesh` at each agent of `log` at `tMs`, standing on the floor (`y` is the
 * centre height). Vehicles face the way they last moved.
 */
export function placeAgents(
  mesh: THREE.InstancedMesh,
  log: TrackLog,
  tMs: number,
  world: ToWorld,
  { y, heading }: { y: number; heading: boolean },
): void {
  const placed = placeTracksAt(log, tMs);
  const before = heading
    ? HEADING_MS.map(
        (back) => new Map(placeTracksAt(log, Math.max(0, tMs - back)).map((a) => [a.agent, a])),
      )
    : [];
  placed.forEach((a, i) => {
    const [x, z] = world([a.xMm / 1000, a.yMm / 1000]);
    o.position.set(x, y, z);
    o.rotation.set(0, 0, 0);
    for (const earlier of before) {
      const b = earlier.get(a.agent);
      if (!b) continue;
      const [bx, bz] = world([b.xMm / 1000, b.yMm / 1000]);
      if (Math.hypot(x - bx, z - bz) <= 0.01) continue;
      o.rotation.set(0, -Math.atan2(z - bz, x - bx), 0);
      break;
    }
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
  });
  mesh.count = placed.length;
  mesh.instanceMatrix.needsUpdate = true;
  // The renderer culls against bounds it works out once; agents move, so they are redone here.
  mesh.computeBoundingSphere();
}
