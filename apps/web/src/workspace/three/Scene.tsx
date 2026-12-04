import { Line } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { colors, type SceneTheme } from "@torvel/ui";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { entityFloorPosition, pathPoints } from "../../data/geometry.ts";
import type { EntityPlacement, FloorLayout, ModelDocument } from "../../data/types.ts";
import { latestSample, mixPoint, placeToken } from "../../state/frame-bus.ts";
import { floorToWorld } from "./framing.ts";
import { clay, signalMaterial } from "./materials.ts";
import { pendingRings } from "./pending-outline.ts";

/** Hemisphere sky/ground, a shadow-casting key light and a soft fill, from the theme record. */
export function SceneLights({ theme, shadowMap }: { theme: SceneTheme; shadowMap: number }) {
  return (
    <>
      <hemisphereLight args={[theme.hemi.sky, theme.hemi.ground, theme.hemi.intensity]} />
      <directionalLight
        position={[...theme.key.position]}
        color={theme.key.color}
        intensity={theme.key.intensity}
        castShadow
        shadow-mapSize={[shadowMap, shadowMap]}
        shadow-camera-left={-36}
        shadow-camera-right={36}
        shadow-camera-top={26}
        shadow-camera-bottom={-26}
        shadow-camera-near={1}
        shadow-camera-far={90}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
      />
      <directionalLight
        position={[...theme.fill.position]}
        color={theme.fill.color}
        intensity={theme.fill.intensity}
      />
    </>
  );
}

/** Ground outside the floor, the floor slab, and dashed area outlines. */
export function FloorBase({
  layout,
  theme,
  onGround,
}: {
  layout: FloorLayout;
  theme: SceneTheme;
  onGround?: {
    move(e: { point: THREE.Vector3 }): void;
    click(e: { delta: number }): void;
  };
}) {
  const groundMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: theme.ground, roughness: 1 }),
    [theme.ground],
  );
  return (
    <group>
      <mesh
        rotation-x={-Math.PI / 2}
        position={[0, -0.02, 0]}
        receiveShadow
        material={groundMat}
        {...(onGround ? { onPointerMove: onGround.move, onClick: onGround.click } : {})}
      >
        <planeGeometry args={[600, 600]} />
      </mesh>
      <mesh
        rotation-x={-Math.PI / 2}
        position={[0, -0.005, 0]}
        receiveShadow
        material={clay(theme, "floor")}
        raycast={noRaycast}
      >
        <planeGeometry args={[layout.width, layout.depth]} />
      </mesh>
      {layout.areas.map((a) => {
        const [x, , z] = floorToWorld(layout, { x: a.x, y: a.y });
        return (
          <group key={a.id}>
            <mesh
              rotation-x={-Math.PI / 2}
              position={[x + a.w / 2, 0, z + a.d / 2]}
              receiveShadow
              material={clay(theme, "area")}
              raycast={noRaycast}
            >
              <planeGeometry args={[a.w, a.d]} />
            </mesh>
            <Line
              points={[
                [x, 0.012, z],
                [x + a.w, 0.012, z],
                [x + a.w, 0.012, z + a.d],
                [x, 0.012, z + a.d],
                [x, 0.012, z],
              ]}
              color={theme.grid.major}
              lineWidth={1}
              dashed
              dashSize={0.4}
              gapSize={0.3}
              raycast={noRaycast}
            />
          </group>
        );
      })}
    </group>
  );
}

const noRaycast = () => null;

/**
 * Blocks a waiting agent proposal would change (UI-ARCHITECTURE §10.3): a dashed amber footprint
 * outline, the plan's mark in 3D. `ids` is `usePendingBlockIds()`; no animation.
 */
export function PendingOutlines({
  layout,
  ids,
  theme,
}: {
  layout: FloorLayout;
  ids: ReadonlySet<string>;
  theme: SceneTheme;
}) {
  const rings = useMemo(() => pendingRings(layout, ids), [layout, ids]);
  return (
    <group>
      {rings.map((r) => (
        <Line
          key={r.id}
          userData={{ agentPending: r.id }}
          points={r.points as [number, number, number][]}
          color={colors[theme.appearance].warning}
          lineWidth={1.5}
          dashed
          dashSize={0.3}
          gapSize={0.2}
          raycast={noRaycast}
        />
      ))}
    </group>
  );
}

/** Conveyors (paths with no waypoints) as belts on legs; walked paths as floor markings. */
export function Paths({ doc, theme }: { doc: ModelDocument; theme: SceneTheme }) {
  const belt = clay(theme, "conveyor");
  const frame = clay(theme, "machineShade");
  return (
    <group>
      {doc.layout.paths.flatMap((p) => {
        const pts = pathPoints(doc.layout, p);
        const conveyor = p.via.length === 0;
        return pts.slice(1).map((q, i) => {
          const a = pts[i];
          if (!a) return null;
          const [ax, , az] = floorToWorld(doc.layout, a);
          const [bx, , bz] = floorToWorld(doc.layout, q);
          const len = Math.hypot(bx - ax, bz - az);
          const angle = Math.atan2(bz - az, bx - ax);
          return (
            <group
              // biome-ignore lint/suspicious/noArrayIndexKey: path legs are positional
              key={`${p.id}-${i}`}
              position={[(ax + bx) / 2, 0, (az + bz) / 2]}
              rotation-y={-angle}
            >
              {conveyor ? (
                <>
                  <mesh position={[0, 0.62, 0]} castShadow receiveShadow material={belt}>
                    <boxGeometry args={[len, 0.08, 0.7]} />
                  </mesh>
                  {[-0.4, 0.4].map((dz) => (
                    <mesh key={dz} position={[0, 0.66, dz]} castShadow material={frame}>
                      <boxGeometry args={[len, 0.14, 0.06]} />
                    </mesh>
                  ))}
                  {legOffsets(len).map((off) => (
                    <mesh key={off} position={[off, 0.3, 0]} castShadow material={frame}>
                      <boxGeometry args={[0.08, 0.6, 0.6]} />
                    </mesh>
                  ))}
                </>
              ) : (
                <mesh
                  position={[0, 0.008, 0]}
                  rotation-x={-Math.PI / 2}
                  receiveShadow
                  material={belt}
                  raycast={noRaycast}
                >
                  <planeGeometry args={[len + 0.6, 0.5]} />
                </mesh>
              )}
            </group>
          );
        });
      })}
    </group>
  );
}

function legOffsets(len: number): number[] {
  const n = Math.max(2, Math.floor(len / 1.6));
  return Array.from({ length: n + 1 }, (_, k) => -len / 2 + (k * len) / n);
}

const MAX_ENTITIES = 1024;

/**
 * Entity tokens as one instanced mesh, placed on every rendered frame from the frame bus (no
 * React renders). `flat` draws the plan's discs instead of the scene's boxes.
 */
export function Entities({
  doc,
  theme,
  flat = false,
}: {
  doc: ModelDocument;
  theme: SceneTheme;
  flat?: boolean;
}) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const material = useMemo(() => signalMaterial(), []);
  const conns = useMemo(() => new Map(doc.connections.map((c) => [c.id, c])), [doc.connections]);
  const tint = useMemo(
    () => ({
      normal: new THREE.Color(theme.entity.normal),
      rework: new THREE.Color(theme.entity.rework),
    }),
    [theme],
  );

  useFrame(() => {
    const m = mesh.current;
    if (!m) return;
    const { tokens } = latestSample();
    const place = (p: EntityPlacement) => entityFloorPosition(doc.layout, conns, p);
    const n = Math.min(MAX_ENTITIES, tokens.length);
    for (let i = 0; i < n; i++) {
      const tok = tokens[i];
      if (!tok) continue;
      const e = tok.entity;
      const p = placeToken(tok, place, mixPoint);
      const [x, , z] = floorToWorld(doc.layout, p);
      const onBlock = e.placement.at === "block" ? doc.blocks[e.placement.block] : undefined;
      const y = flat
        ? 0.05
        : p.onEdge
          ? 0.84
          : onBlock?.kind === "processor"
            ? 1.12
            : onBlock?.kind === "sink"
              ? 0.3
              : 0.92;
      dummy.position.set(x, y, z);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
      m.setColorAt(i, e.rework ? tint.rework : tint.normal);
    }
    m.count = n;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={mesh}
      args={[undefined, undefined, MAX_ENTITIES]}
      material={material}
      castShadow={!flat}
      frustumCulled={false}
      raycast={noRaycast}
      count={0}
    >
      {flat ? (
        <cylinderGeometry args={[0.2, 0.2, 0.05, 20]} />
      ) : (
        <boxGeometry args={[0.34, 0.34, 0.34]} />
      )}
    </instancedMesh>
  );
}
