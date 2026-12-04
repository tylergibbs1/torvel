import { useFrame } from "@react-three/fiber";
import { PathNetwork, type Spot, spotOf } from "@torvel/model";
import type { SceneTheme } from "@torvel/ui";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { pathPoints } from "../../data/geometry.ts";
import { motionFeed } from "../../data/motion-feed.ts";
import type { ModelDocument } from "../../data/types.ts";
import { playheadMs } from "../../state/frame-bus.ts";
import { WALKER } from "../movement/agents.ts";
import { floorToWorld } from "./framing.ts";
import { along, wayOf } from "./motion/walk-way.ts";

/**
 * The ways units walk between places, as the engine timed them: along the drawn paths of
 * the transport links, or straight where no path joins two places (model/walks.ts).
 */
function useWays(doc: ModelDocument) {
  return useMemo(() => {
    const followed = new Set(
      Object.values(doc.blocks).flatMap((b) =>
        b?.kind === "transportLink" && b.path !== null ? [b.path] : [],
      ),
    );
    const network = new PathNetwork(
      doc.layout.paths
        .filter((p) => followed.has(p.id))
        .map((p) => ({ points: pathPoints(doc.layout, p) })),
    );
    const spot = (id: string): Spot | null => {
      const fp = doc.layout.footprints[id as keyof typeof doc.layout.footprints];
      return fp ? spotOf({ ...fp, size: { width: fp.w, depth: fp.d, height: 1 } }) : null;
    };
    const ways = new Map<string, ReturnType<typeof wayOf> | null>();
    return (from: string, to: string): ReturnType<typeof wayOf> | null => {
      const key = `${from} ${to}`;
      if (!ways.has(key)) {
        const a = spot(from);
        const b = spot(to);
        ways.set(key, a && b ? wayOf(network.route(a, b)) : null);
      }
      return ways.get(key) ?? null;
    };
  }, [doc]);
}

const o = new THREE.Object3D();

/**
 * Units of walking resource pools on their way, from the run's motion log at the playhead:
 * one figure per unit walking, placed on every rendered frame (no React renders).
 */
export function WalkingUnits({ doc, theme }: { doc: ModelDocument; theme: SceneTheme }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const units = useMemo(
    () =>
      Object.values(doc.blocks).reduce(
        (n, b) => n + (b?.kind === "resourcePool" && b.movement !== null ? b.capacity : 0),
        0,
      ),
    [doc.blocks],
  );
  const wayBetween = useWays(doc);

  useFrame(() => {
    const m = mesh.current;
    if (!m) return;
    const t = playheadMs(performance.now());
    const walking = t === null ? [] : motionFeed.store.walks.at(t);
    let n = 0;
    for (const w of walking) {
      const way = n < units ? wayBetween(w.from, w.to) : null;
      if (!way) continue;
      const here = along(way, w.progress);
      const ahead = along(way, Math.min(1, w.progress + 0.01));
      const [x, , z] = floorToWorld(doc.layout, here);
      const [ax, , az] = floorToWorld(doc.layout, ahead);
      o.position.set(x, WALKER.high / 2, z);
      o.rotation.set(0, ax === x && az === z ? 0 : -Math.atan2(az - z, ax - x), 0);
      o.updateMatrix();
      m.setMatrixAt(n++, o.matrix);
    }
    m.count = n;
    m.instanceMatrix.needsUpdate = true;
    // The renderer culls against bounds it works out once; units move, so they are redone here.
    m.computeBoundingSphere();
  });

  if (units === 0) return null;
  return (
    <instancedMesh key={`u${units}`} ref={mesh} args={[undefined, undefined, units]} castShadow>
      <cylinderGeometry args={[WALKER.radius, WALKER.radius, WALKER.high, 12]} />
      <meshStandardMaterial color={theme.movement.walker} roughness={0.8} />
    </instancedMesh>
  );
}
