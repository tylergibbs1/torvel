import { Line } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { activeStays, MotionIndex } from "@torvel/contracts";
import { colors, type SceneTheme } from "@torvel/ui";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { entityFloorPosition, pathPoints } from "../../data/geometry.ts";
import { motionFeed } from "../../data/motion-feed.ts";
import type { EntityPlacement, FloorLayout, ModelDocument } from "../../data/types.ts";
import { latestSample, mixPoint, placeToken, playheadMs } from "../../state/frame-bus.ts";
import { entityShapes } from "./entity-meshes.ts";
import { floorToWorld } from "./framing.ts";
import { clay, signalMaterial, withTintGlow } from "./materials.ts";
import { useMeshPack } from "./mesh-pack.ts";
import { type Holder, holders, placeAt, poses } from "./motion/place.ts";
import { pendingRings } from "./pending-outline.ts";

/**
 * Image-based light from a room generated in code (three's RoomEnvironment, pre-filtered by
 * PMREM): soft reflections and form shading on every standard material, with no HDR file to
 * fetch. Low intensity, so the key light and the clay palette still set the look.
 */
function RoomLight({ intensity }: { intensity: number }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const target = pmrem.fromScene(room, 0.04);
    room.dispose();
    pmrem.dispose();
    scene.environment = target.texture;
    scene.environmentIntensity = intensity;
    return () => {
      scene.environment = null;
      target.dispose();
    };
  }, [gl, scene, intensity]);
  return null;
}

/** Hemisphere sky/ground, a shadow-casting key light and a soft fill, from the theme record. */
export function SceneLights({ theme, shadowMap }: { theme: SceneTheme; shadowMap: number }) {
  return (
    <>
      <RoomLight intensity={theme.appearance === "dark" ? 0.32 : 0.45} />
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
                  {/* Belt top at 0.86 m, where parts ride (motion/place.ts SURFACE.conveyor). */}
                  <mesh position={[0, 0.82, 0]} castShadow receiveShadow material={belt}>
                    <boxGeometry args={[len, 0.08, 0.62]} />
                  </mesh>
                  {[-1, 1].map((side) => (
                    <mesh
                      key={side}
                      position={[side * (len / 2), 0.82, 0]}
                      rotation-x={Math.PI / 2}
                      castShadow
                      material={frame}
                    >
                      <cylinderGeometry args={[0.06, 0.06, 0.66, 16]} />
                    </mesh>
                  ))}
                  {[-0.36, 0.36].map((dz) => (
                    <mesh key={dz} position={[0, 0.84, dz]} castShadow material={frame}>
                      <boxGeometry args={[len, 0.16, 0.05]} />
                    </mesh>
                  ))}
                  {legOffsets(len).map((off) => (
                    <group key={off} position={[off, 0, 0]}>
                      {[-0.3, 0.3].map((dz) => (
                        <mesh key={dz} position={[0, 0.39, dz]} castShadow material={frame}>
                          <boxGeometry args={[0.06, 0.78, 0.06]} />
                        </mesh>
                      ))}
                      <mesh position={[0, 0.2, 0]} material={frame}>
                        <boxGeometry args={[0.05, 0.05, 0.6]} />
                      </mesh>
                    </group>
                  ))}
                </>
              ) : (
                // A marked aisle: a faint lane between two painted edge lines.
                <group raycast={noRaycast}>
                  <mesh
                    position={[0, 0.006, 0]}
                    rotation-x={-Math.PI / 2}
                    receiveShadow
                    material={clay(theme, "area")}
                    raycast={noRaycast}
                  >
                    <planeGeometry args={[len + 1.4, 1.4]} />
                  </mesh>
                  {[-0.7, 0.7].map((dz) => (
                    <mesh
                      key={dz}
                      position={[0, 0.009, dz]}
                      rotation-x={-Math.PI / 2}
                      material={clay(theme, "machineShade")}
                      raycast={noRaycast}
                    >
                      <planeGeometry args={[len + 1.4, 0.08]} />
                    </mesh>
                  ))}
                </group>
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
/** Entities drawn from the run's motion log (docs/audits/3d-realism.md has the measured budget). */
const MAX_MOVING = 32_768;
/** Rebuild the motion index at most this often; newer stays are scanned until then. */
const INDEX_REBUILD_MS = 1000;

/** Pack meshes for moving entities (a tote) and the vehicles that carry them (a forklift). */
const ENTITY_MESHES = ["forklift", "tote"] as const;
const NO_MESHES = [] as const;

/**
 * Where the run's motion log puts every entity at the playhead, kept between frames: the index
 * is rebuilt when the log grew (at most once a second) and when holders change with the doc.
 */
function useMotionPlacer(doc: ModelDocument) {
  return useMemo(() => {
    let index: MotionIndex | null = null;
    let builtAt = 0;
    let hold: Holder[] = [];
    let holdFor: unknown = null;
    const active = activeStays(MAX_MOVING);
    const out = poses(MAX_MOVING);
    return (now: number) => {
      const store = motionFeed.store;
      const t = playheadMs(now);
      if (store.count === 0 || t === null) return null;
      if (
        index === null ||
        index.store !== store ||
        (index.stale && now - builtAt > INDEX_REBUILD_MS)
      ) {
        index = new MotionIndex(store);
        builtAt = now;
      }
      if (holdFor !== store.objects) {
        hold = holders(doc, store.objects, motionFeed.blockOf);
        holdFor = store.objects;
      }
      placeAt(index, hold, t, active, out);
      return out;
    };
  }, [doc]);
}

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
  const carriers = useRef<THREE.InstancedMesh>(null);
  const carrierShades = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const pack = useMeshPack(flat ? NO_MESHES : ENTITY_MESHES);
  const shapes = useMemo(() => entityShapes(pack), [pack]);
  const material = useMemo(
    () =>
      shapes.entityLit
        ? withTintGlow(new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0 }))
        : signalMaterial(),
    [shapes.entityLit],
  );
  const conns = useMemo(() => new Map(doc.connections.map((c) => [c.id, c])), [doc.connections]);
  const tint = useMemo(
    () => ({
      normal: new THREE.Color(theme.entity.normal),
      rework: new THREE.Color(theme.entity.rework),
    }),
    [theme],
  );

  const placer = useMotionPlacer(doc);

  useFrame(() => {
    const m = mesh.current;
    if (!m) return;
    const moving = flat ? null : placer(performance.now());
    const c = carriers.current;
    const cs = carrierShades.current;
    if (c) c.count = 0;
    if (cs) cs.count = 0;
    if (moving) {
      let carried = 0;
      for (let i = 0; i < moving.count; i++) {
        const [x, , z] = floorToWorld(doc.layout, { x: moving.x[i] ?? 0, y: moving.y[i] ?? 0 });
        const onCarrier = moving.carried[i] === 1;
        dummy.position.set(x, onCarrier ? shapes.deck : (moving.z[i] ?? 0), z);
        dummy.rotation.set(0, -(moving.yaw[i] ?? 0), 0);
        dummy.updateMatrix();
        m.setMatrixAt(i, dummy.matrix);
        m.setColorAt(i, tint.normal);
        if (c && onCarrier) {
          dummy.position.y = 0;
          dummy.updateMatrix();
          c.setMatrixAt(carried, dummy.matrix);
          cs?.setMatrixAt(carried, dummy.matrix);
          carried++;
        }
      }
      for (const k of [c, cs]) {
        if (!k) continue;
        k.count = carried;
        k.instanceMatrix.needsUpdate = true;
      }
      m.count = moving.count;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      return;
    }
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
      dummy.position.set(x, flat ? y : y - 0.17, z);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
      m.setColorAt(i, e.rework ? tint.rework : tint.normal);
    }
    m.count = n;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });

  return (
    <>
      <instancedMesh
        ref={mesh}
        args={[undefined, undefined, flat ? MAX_ENTITIES : MAX_MOVING]}
        material={material}
        castShadow={!flat}
        frustumCulled={false}
        raycast={noRaycast}
        count={0}
      >
        {flat ? (
          <cylinderGeometry args={[0.2, 0.2, 0.05, 20]} />
        ) : (
          <primitive object={shapes.entity} attach="geometry" />
        )}
      </instancedMesh>
      {!flat && (
        <instancedMesh
          key={shapes.carrierBody.uuid}
          ref={carriers}
          args={[shapes.carrierBody, undefined, MAX_MOVING]}
          material={clay(theme, "machine")}
          castShadow
          receiveShadow
          frustumCulled={false}
          raycast={noRaycast}
          count={0}
        />
      )}
      {!flat && shapes.carrierShade && (
        <instancedMesh
          key={shapes.carrierShade.uuid}
          ref={carrierShades}
          args={[shapes.carrierShade, undefined, MAX_MOVING]}
          material={clay(theme, "conveyor")}
          castShadow
          receiveShadow
          frustumCulled={false}
          raycast={noRaycast}
          count={0}
        />
      )}
    </>
  );
}
