import { useFrame } from "@react-three/fiber";
import type { Spot } from "@torvel/model";
import type { SceneTheme } from "@torvel/ui";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { motionFeed } from "../../data/motion-feed.ts";
import { elevationOf, footprintSpot, routerOf } from "../../data/space.ts";
import type { ModelDocument } from "../../data/types.ts";
import { playheadMs } from "../../state/frame-bus.ts";
import { WALKER } from "../movement/agents.ts";
import { floorToWorld } from "./framing.ts";
import { along, wayOf } from "./motion/walk-way.ts";

/**
 * The ways units walk between places, as the engine timed them: along the drawn paths of
 * the networks, or around walls where none joins two places (model/space/router.ts).
 */
function useWays(doc: ModelDocument) {
  return useMemo(() => {
    const router = routerOf(doc);
    const spot = (id: string): Spot | null => {
      const fp = doc.layout.footprints[id as keyof typeof doc.layout.footprints];
      return fp ? footprintSpot(fp) : null;
    };
    const ways = new Map<string, ReturnType<typeof wayOf> | null>();
    return (from: string, to: string): ReturnType<typeof wayOf> | null => {
      const key = `${from} ${to}`;
      if (!ways.has(key)) {
        const a = spot(from);
        const b = spot(to);
        const route = a && b ? router.route(a, b) : null;
        ways.set(
          key,
          route
            ? wayOf(route.points.map((p) => ({ ...p, z: elevationOf(doc.space.levels, p.level) })))
            : null,
        );
      }
      return ways.get(key) ?? null;
    };
  }, [doc]);
}

const o = new THREE.Object3D();

/** A fleet vehicle as drawn while it drives: a low body, longer than it is wide, metres. */
const FLEET_VEHICLE = { long: 1.8, wide: 1, high: 1.2 } as const;

type Mover = "walker" | "vehicle";

/**
 * Units of walking resource pools and fleet vehicles on their way, from the run's motion log
 * at the playhead: one figure or vehicle per mover, placed on every rendered frame (no React
 * renders). Vehicles are placed at constant speed along the way; the engine's speed-up and
 * braking only set when each drive starts and ends.
 */
export function WalkingUnits({ doc, theme }: { doc: ModelDocument; theme: SceneTheme }) {
  const walkers = useRef<THREE.InstancedMesh>(null);
  const vehicles = useRef<THREE.InstancedMesh>(null);
  const counts = useMemo(() => {
    const c: Record<Mover, number> = { walker: 0, vehicle: 0 };
    for (const b of Object.values(doc.blocks)) {
      if (b?.kind === "resourcePool" && b.movement !== null) c.walker += b.capacity;
      if (b?.kind === "fleet") c.vehicle += b.vehicles;
    }
    return c;
  }, [doc.blocks]);
  const wayBetween = useWays(doc);

  useFrame(() => {
    const t = playheadMs(performance.now());
    const moving = t === null ? [] : motionFeed.store.walks.at(t);
    const meshes: Record<Mover, THREE.InstancedMesh | null> = {
      walker: walkers.current,
      vehicle: vehicles.current,
    };
    const placed: Record<Mover, number> = { walker: 0, vehicle: 0 };
    for (const w of moving) {
      const mover: Mover = doc.blocks[w.pool]?.kind === "fleet" ? "vehicle" : "walker";
      const m = meshes[mover];
      const way = m && placed[mover] < counts[mover] ? wayBetween(w.from, w.to) : null;
      if (!m || !way) continue;
      const here = along(way, w.progress);
      const ahead = along(way, Math.min(1, w.progress + 0.01));
      const [x, , z] = floorToWorld(doc.layout, here);
      const [ax, , az] = floorToWorld(doc.layout, ahead);
      const high = mover === "walker" ? WALKER.high : FLEET_VEHICLE.high;
      o.position.set(x, here.z + high / 2, z);
      o.rotation.set(0, ax === x && az === z ? 0 : -Math.atan2(az - z, ax - x), 0);
      o.updateMatrix();
      m.setMatrixAt(placed[mover]++, o.matrix);
    }
    for (const mover of ["walker", "vehicle"] as const) {
      const m = meshes[mover];
      if (!m) continue;
      m.count = placed[mover];
      m.instanceMatrix.needsUpdate = true;
      // The renderer culls against bounds it works out once; movers move, so they are redone.
      m.computeBoundingSphere();
    }
  });

  return (
    <>
      {counts.walker > 0 && (
        <instancedMesh
          key={`u${counts.walker}`}
          ref={walkers}
          args={[undefined, undefined, counts.walker]}
          castShadow
        >
          <cylinderGeometry args={[WALKER.radius, WALKER.radius, WALKER.high, 12]} />
          <meshStandardMaterial color={theme.movement.walker} roughness={0.8} />
        </instancedMesh>
      )}
      {counts.vehicle > 0 && (
        <instancedMesh
          key={`v${counts.vehicle}`}
          ref={vehicles}
          args={[undefined, undefined, counts.vehicle]}
          castShadow
        >
          <boxGeometry args={[FLEET_VEHICLE.long, FLEET_VEHICLE.high, FLEET_VEHICLE.wide]} />
          <meshStandardMaterial color={theme.movement.vehicle} roughness={0.6} />
        </instancedMesh>
      )}
    </>
  );
}
