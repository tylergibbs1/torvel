import { useFrame } from "@react-three/fiber";
import type { SceneTheme } from "@torvel/ui";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { motionFeed } from "../../data/motion-feed.ts";
import type { ModelDocument } from "../../data/types.ts";
import { playheadMs } from "../../state/frame-bus.ts";
import { WALKER } from "../movement/agents.ts";
import { floorToWorld } from "./framing.ts";
import { FLEET_VEHICLE, vehiclePose, waysOf } from "./motion/vehicles.ts";
import { along } from "./motion/walk-way.ts";

const o = new THREE.Object3D();

/**
 * Units of walking resource pools on their way, and every fleet vehicle, from the run's motion
 * log at the playhead: placed on every rendered frame (no React renders). A vehicle stands where
 * its last drive ended, at home before its first, and shows amber while it waits at a zone.
 * Movers are placed at constant speed along each motion; the engine's speed-up and braking only
 * set when each motion starts and ends.
 */
export function WalkingUnits({ doc, theme }: { doc: ModelDocument; theme: SceneTheme }) {
  const walkers = useRef<THREE.InstancedMesh>(null);
  const vehicles = useRef<THREE.InstancedMesh>(null);
  const { walkerCount, fleets } = useMemo(() => {
    let walkerCount = 0;
    const fleets: { id: string; vehicles: number }[] = [];
    for (const b of Object.values(doc.blocks)) {
      if (b?.kind === "resourcePool" && b.movement !== null) walkerCount += b.capacity;
      if (b?.kind === "fleet") fleets.push({ id: b.id, vehicles: b.vehicles });
    }
    return { walkerCount, fleets };
  }, [doc.blocks]);
  const vehicleCount = fleets.reduce((n, f) => n + f.vehicles, 0);
  const ways = useMemo(() => waysOf(doc), [doc]);
  const tint = useMemo(
    () => ({
      driving: new THREE.Color(theme.movement.vehicle),
      waiting: new THREE.Color(theme.movement.signal.amber),
    }),
    [theme],
  );

  useFrame(() => {
    const t = playheadMs(performance.now());
    const walks = motionFeed.store.walks;
    const w = walkers.current;
    if (w) {
      let n = 0;
      for (const at of t === null ? [] : walks.at(t)) {
        if (doc.blocks[at.pool]?.kind === "fleet" || n >= walkerCount) continue;
        const way = ways(at.pool, at.from, at.to);
        if (!way) continue;
        const here = along(way, at.progress);
        const ahead = along(way, Math.min(1, at.progress + 0.01));
        const [x, , z] = floorToWorld(doc.layout, here);
        const [ax, , az] = floorToWorld(doc.layout, ahead);
        o.position.set(x, here.z + WALKER.high / 2, z);
        o.rotation.set(0, ax === x && az === z ? 0 : -Math.atan2(az - z, ax - x), 0);
        o.updateMatrix();
        w.setMatrixAt(n++, o.matrix);
      }
      finish(w, n);
    }
    const v = vehicles.current;
    if (v) {
      let n = 0;
      for (const fleet of t === null ? [] : fleets)
        for (let unit = 1; unit <= fleet.vehicles; unit++) {
          const pose = vehiclePose(doc, walks, ways, fleet.id, unit, t ?? 0);
          if (!pose) continue;
          const [x, , z] = floorToWorld(doc.layout, pose);
          o.position.set(x, pose.z + FLEET_VEHICLE.high / 2, z);
          o.rotation.set(0, -pose.yaw, 0);
          o.updateMatrix();
          v.setMatrixAt(n, o.matrix);
          v.setColorAt(n++, pose.waiting ? tint.waiting : tint.driving);
        }
      finish(v, n);
      if (v.instanceColor) v.instanceColor.needsUpdate = true;
    }
  });

  return (
    <>
      {walkerCount > 0 && (
        <instancedMesh
          key={`u${walkerCount}`}
          ref={walkers}
          args={[undefined, undefined, walkerCount]}
          castShadow
        >
          <cylinderGeometry args={[WALKER.radius, WALKER.radius, WALKER.high, 12]} />
          <meshStandardMaterial color={theme.movement.walker} roughness={0.8} />
        </instancedMesh>
      )}
      {vehicleCount > 0 && (
        <instancedMesh
          key={`v${vehicleCount}`}
          ref={vehicles}
          args={[undefined, undefined, vehicleCount]}
          castShadow
        >
          <boxGeometry args={[FLEET_VEHICLE.long, FLEET_VEHICLE.high, FLEET_VEHICLE.wide]} />
          <meshStandardMaterial roughness={0.6} />
        </instancedMesh>
      )}
    </>
  );
}

function finish(m: THREE.InstancedMesh, count: number) {
  m.count = count;
  m.instanceMatrix.needsUpdate = true;
  // The renderer culls against bounds it works out once; movers move, so they are redone.
  m.computeBoundingSphere();
}
