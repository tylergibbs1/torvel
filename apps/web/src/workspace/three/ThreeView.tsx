import {
  ContactShadows,
  Grid,
  Html,
  Line,
  OrbitControls,
  OrthographicCamera,
  PerspectiveCamera,
} from "@react-three/drei";
import { Canvas, type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import {
  colors,
  SegmentedControl,
  STATE_TOKEN,
  scene as scenePalette,
  type ThemeName,
} from "@unbuilt/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { entityFloorPosition, pathPoints } from "../../data/geometry.ts";
import type {
  Block,
  BlockState,
  EntityPlacement,
  FloorLayout,
  Footprint,
  ModelDocument,
} from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { latestSample, mixPoint, onDraw, placeToken } from "../../state/frame-bus.ts";
import { useDoc } from "../../state/model-store.ts";
import { useBlockLive } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";

type Camera = "perspective" | "orthographic";

/** Floor (x, y) in metres → three.js world, centred on the floor, y up. */
const world = (layout: FloorLayout, x: number, y: number): [number, number] => [
  x - layout.width / 2,
  y - layout.depth / 2,
];

export function ThreeView() {
  const doc = useDoc();
  const theme = useUi((s) => s.theme);
  const [camera, setCamera] = useState<Camera>("perspective");
  const pal = scenePalette[theme];
  // Contact shadows bake once; re-bake when machines move, are added or removed.
  const shadowKey = useMemo(
    () => JSON.stringify([doc.layout.footprints, doc.order]),
    [doc.layout.footprints, doc.order],
  );

  return (
    <div className="absolute inset-0" data-handle="view:3d">
      <Canvas
        frameloop="demand"
        shadows
        dpr={[1, 2]}
        gl={{ antialias: true }}
        onPointerMissed={() => useUi.getState().select([])}
      >
        <RunInvalidator />
        <color attach="background" args={[pal.background]} />
        <fog attach="fog" args={[pal.background, 60, 120]} />
        {camera === "perspective" ? (
          <PerspectiveCamera makeDefault position={[-4, 24, 30]} fov={36} />
        ) : (
          <OrthographicCamera makeDefault position={[-30, 40, 40]} zoom={22} />
        )}
        <OrbitControls
          makeDefault
          target={[0, 0, 0]}
          maxPolarAngle={Math.PI / 2.15}
          enableDamping
          dampingFactor={0.12}
        />
        <Lights theme={theme} />
        <Floor layout={doc.layout} theme={theme} />
        <Paths doc={doc} theme={theme} />
        {doc.order.map((id) => {
          const b = doc.blocks[id];
          const fp = doc.layout.footprints[id];
          return b && fp ? (
            <Machine key={id} block={b} fp={fp} layout={doc.layout} theme={theme} />
          ) : null;
        })}
        <Entities doc={doc} theme={theme} />
        <ContactShadows
          key={shadowKey}
          frames={1}
          position={[0, 0.01, 0]}
          scale={[doc.layout.width + 6, doc.layout.depth + 6]}
          opacity={theme === "dark" ? 0.55 : 0.35}
          blur={2.4}
          far={6}
          resolution={1024}
        />
      </Canvas>
      <div className="absolute top-3 left-3 flex items-center gap-2">
        <SegmentedControl
          aria-label={t("three.camera")}
          value={camera}
          onValueChange={setCamera}
          options={[
            { value: "perspective", label: t("three.perspective") },
            { value: "orthographic", label: t("three.orthographic") },
          ]}
        />
      </div>
      <div className="pointer-events-none absolute right-3 bottom-3 text-11 text-faint">
        {t("three.hint")}
      </div>
    </div>
  );
}

/**
 * The canvas renders on demand: only when something in the scene changes, and while a run is
 * live, once per animation frame the frame bus draws (which includes blending between frames).
 */
function RunInvalidator() {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => onDraw(() => invalidate()), [invalidate]);
  return null;
}

function Lights({ theme }: { theme: ThemeName }) {
  return (
    <>
      <hemisphereLight
        args={[scenePalette[theme].sky, scenePalette[theme].ground, theme === "dark" ? 0.9 : 1.1]}
      />
      <directionalLight
        position={[-18, 30, 14]}
        intensity={theme === "dark" ? 1.6 : 1.9}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-30}
        shadow-camera-right={30}
        shadow-camera-top={20}
        shadow-camera-bottom={-20}
        shadow-bias={-0.0004}
      />
      <ambientLight intensity={theme === "dark" ? 0.25 : 0.4} />
    </>
  );
}

function Floor({ layout, theme }: { layout: FloorLayout; theme: ThemeName }) {
  const pal = scenePalette[theme];
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.02, 0]} receiveShadow>
        <planeGeometry args={[400, 400]} />
        <meshStandardMaterial color={pal.ground} roughness={1} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.005, 0]} receiveShadow>
        <planeGeometry args={[layout.width, layout.depth]} />
        <meshStandardMaterial color={pal.floor} roughness={0.95} />
      </mesh>
      <Grid
        position={[0, 0.001, 0]}
        args={[layout.width, layout.depth]}
        cellSize={1}
        sectionSize={5}
        cellThickness={0.6}
        sectionThickness={1}
        cellColor={pal.grid}
        sectionColor={pal.gridMajor}
        fadeDistance={200}
        infiniteGrid={false}
      />
      {layout.areas.map((a) => {
        const [x, z] = world(layout, a.x, a.y);
        const pts: [number, number, number][] = [
          [x, 0.01, z],
          [x + a.w, 0.01, z],
          [x + a.w, 0.01, z + a.d],
          [x, 0.01, z + a.d],
          [x, 0.01, z],
        ];
        return (
          <Line
            key={a.id}
            points={pts}
            color={pal.marking}
            lineWidth={1}
            dashed
            dashSize={0.4}
            gapSize={0.3}
          />
        );
      })}
    </group>
  );
}

function Paths({ doc, theme }: { doc: ModelDocument; theme: ThemeName }) {
  const pal = scenePalette[theme];
  return (
    <group>
      {doc.layout.paths.map((p) => {
        const pts = pathPoints(doc.layout, p);
        const conveyor = p.via.length === 0;
        return pts.slice(1).map((q, i) => {
          const a = pts[i];
          if (!a) return null;
          const [ax, az] = world(doc.layout, a.x, a.y);
          const [bx, bz] = world(doc.layout, q.x, q.y);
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
                  <mesh position={[0, 0.62, 0]} castShadow receiveShadow>
                    <boxGeometry args={[len, 0.08, 0.7]} />
                    <meshStandardMaterial color={pal.belt} roughness={0.7} />
                  </mesh>
                  {[-0.4, 0.4].map((dz) => (
                    <mesh key={dz} position={[0, 0.66, dz]} castShadow>
                      <boxGeometry args={[len, 0.14, 0.06]} />
                      <meshStandardMaterial color={pal.clayShade} roughness={0.85} />
                    </mesh>
                  ))}
                  {legOffsets(len).map((off) => (
                    <mesh key={off} position={[off, 0.3, 0]} castShadow>
                      <boxGeometry args={[0.08, 0.6, 0.6]} />
                      <meshStandardMaterial color={pal.clayShade} roughness={0.9} />
                    </mesh>
                  ))}
                </>
              ) : (
                <mesh position={[0, 0.006, 0]} rotation-x={-Math.PI / 2} receiveShadow>
                  <planeGeometry args={[len + 0.6, 0.6]} />
                  <meshStandardMaterial
                    color={pal.marking}
                    roughness={1}
                    transparent
                    opacity={0.55}
                  />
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

const STATE_COLOR = (theme: ThemeName, s: BlockState) => colors[theme][STATE_TOKEN[s]];

function Machine({
  block,
  fp,
  layout,
  theme,
}: {
  block: Block;
  fp: Footprint;
  layout: FloorLayout;
  theme: ThemeName;
}) {
  const selected = useUi((s) => s.selection.includes(block.id));
  const state = useBlockLive(block.id, (b) => b.state);
  const [hover, setHover] = useState(false);
  useEffect(() => {
    if (!hover) return;
    return () => {
      document.body.style.cursor = "";
    };
  }, [hover]);
  const pal = scenePalette[theme];
  const [x, z] = world(layout, fp.x, fp.y);
  const clay = <meshStandardMaterial color={pal.clay} roughness={0.92} metalness={0} />;
  const shade = <meshStandardMaterial color={pal.clayShade} roughness={0.95} />;
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const ui = useUi.getState();
    if (e.shiftKey || e.metaKey) ui.toggleSelected(block.id);
    else ui.select([block.id]);
  };
  const { w, d } = fp;
  const height = machineHeight(block);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: three.js scene node, not DOM; selection also works from the tree and canvas
    <group
      position={[x, 0, z]}
      rotation-y={(-fp.rotation * Math.PI) / 180}
      onClick={onClick}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHover(true);
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        setHover(false);
        document.body.style.cursor = "";
      }}
    >
      {block.kind === "processor" && (
        <>
          <mesh position={[0, 0.5, 0]} castShadow receiveShadow>
            <boxGeometry args={[w * 0.82, 1, d * 0.72]} />
            {clay}
          </mesh>
          <mesh position={[-w * 0.12, 1.25, -d * 0.08]} castShadow>
            <boxGeometry args={[w * 0.42, 0.5, d * 0.46]} />
            {clay}
          </mesh>
          <mesh position={[w * 0.3, 1.1, d * 0.3]} rotation-x={-0.5} castShadow>
            <boxGeometry args={[0.5, 0.36, 0.08]} />
            {shade}
          </mesh>
          <mesh position={[0, 0.9, d * 0.38]} castShadow receiveShadow>
            <boxGeometry args={[w * 0.9, 0.06, d * 0.22]} />
            {shade}
          </mesh>
        </>
      )}
      {block.kind === "source" && (
        <>
          <mesh position={[0, 0.15, 0]} castShadow receiveShadow>
            <boxGeometry args={[w, 0.3, d]} />
            {clay}
          </mesh>
          <mesh position={[-w / 2 + 0.1, 1.3, 0]} castShadow>
            <boxGeometry args={[0.2, 2.3, d]} />
            {clay}
          </mesh>
          <mesh position={[-w / 2 + 0.22, 1.3, 0]}>
            <boxGeometry args={[0.04, 1.8, d * 0.7]} />
            {shade}
          </mesh>
        </>
      )}
      {(block.kind === "queue" || block.kind === "storage") && (
        <>
          {[-1, 1].flatMap((sx) =>
            [-1, 1].map((sz) => (
              <mesh key={`${sx}${sz}`} position={[(sx * w) / 2.2, 0.35, (sz * d) / 2.4]} castShadow>
                <boxGeometry args={[0.08, 0.7, 0.08]} />
                {shade}
              </mesh>
            )),
          )}
          <mesh position={[0, 0.68, 0]} castShadow receiveShadow>
            <boxGeometry args={[w, 0.06, d * 0.9]} />
            {clay}
          </mesh>
          {Array.from({ length: Math.floor(w / 0.35) }, (_, k) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: positional rollers
            <mesh key={k} position={[-w / 2 + 0.2 + k * 0.35, 0.73, 0]} rotation-x={Math.PI / 2}>
              <cylinderGeometry args={[0.04, 0.04, d * 0.86, 10]} />
              {shade}
            </mesh>
          ))}
        </>
      )}
      {block.kind === "router" && (
        <>
          <mesh position={[0, 0.35, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[w * 0.42, w * 0.48, 0.7, 24]} />
            {clay}
          </mesh>
          <mesh position={[0, 0.74, 0]} rotation-y={0.6} castShadow>
            <boxGeometry args={[w * 0.8, 0.06, 0.12]} />
            {shade}
          </mesh>
        </>
      )}
      {block.kind === "sink" && (
        <>
          {(
            [
              [0, 0.45, d / 2 - 0.05, w, 0.1],
              [0, 0.45, -d / 2 + 0.05, w, 0.1],
            ] as const
          ).map(([px, py, pz, sw, sd]) => (
            <mesh key={pz} position={[px, py, pz]} castShadow receiveShadow>
              <boxGeometry args={[sw, 0.9, sd]} />
              {clay}
            </mesh>
          ))}
          {[w / 2 - 0.05, -w / 2 + 0.05].map((px) => (
            <mesh key={px} position={[px, 0.45, 0]} castShadow>
              <boxGeometry args={[0.1, 0.9, d]} />
              {clay}
            </mesh>
          ))}
          <mesh position={[0, 0.05, 0]} receiveShadow>
            <boxGeometry args={[w, 0.1, d]} />
            {shade}
          </mesh>
        </>
      )}
      {block.kind === "resourcePool" && <Operators count={block.capacity} w={w} theme={theme} />}
      {(block.kind === "delay" ||
        block.kind === "batch" ||
        block.kind === "split" ||
        block.kind === "transportLink") && (
        <mesh position={[0, 0.4, 0]} castShadow receiveShadow>
          <boxGeometry args={[w * 0.8, 0.8, d * 0.8]} />
          {clay}
        </mesh>
      )}

      {block.kind !== "resourcePool" && (
        <group position={[w * 0.38, 0, -d * 0.32]}>
          <mesh position={[0, height / 2 + 0.3, 0]}>
            <cylinderGeometry args={[0.025, 0.025, height + 0.6, 6]} />
            {shade}
          </mesh>
          <mesh position={[0, height + 0.66, 0]}>
            <sphereGeometry args={[0.11, 16, 12]} />
            <meshStandardMaterial
              color={state ? STATE_COLOR(theme, state) : pal.clayShade}
              emissive={state ? STATE_COLOR(theme, state) : pal.ground}
              emissiveIntensity={state ? 1.4 : 0}
              toneMapped={false}
            />
          </mesh>
        </group>
      )}

      {(selected || hover) && (
        <Line
          points={[
            [-w / 2 - 0.2, 0.02, -d / 2 - 0.2],
            [w / 2 + 0.2, 0.02, -d / 2 - 0.2],
            [w / 2 + 0.2, 0.02, d / 2 + 0.2],
            [-w / 2 - 0.2, 0.02, d / 2 + 0.2],
            [-w / 2 - 0.2, 0.02, -d / 2 - 0.2],
          ]}
          color={selected ? colors[theme].brand : pal.marking}
          lineWidth={selected ? 2 : 1}
        />
      )}
      {(selected || hover) && (
        <Html position={[0, height + 1.1, 0]} center zIndexRange={[10, 0]}>
          <div className="pointer-events-none rounded-chip bg-surface-2 px-1.5 py-0.5 text-11 whitespace-nowrap text-fg shadow-float">
            {block.name}
          </div>
        </Html>
      )}
    </group>
  );
}

function machineHeight(b: Block): number {
  switch (b.kind) {
    case "processor":
      return 1.5;
    case "source":
      return 2.4;
    case "sink":
      return 0.9;
    case "router":
      return 0.75;
    default:
      return 0.8;
  }
}

function Operators({ count, w, theme }: { count: number; w: number; theme: ThemeName }) {
  const pal = scenePalette[theme];
  const n = Math.min(6, count);
  return (
    <>
      <mesh position={[0, 0.01, 0]} rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[w, 1.6]} />
        <meshStandardMaterial color={pal.marking} transparent opacity={0.3} />
      </mesh>
      {Array.from({ length: n }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: positional figures
        <group key={i} position={[-w / 2 + (w / (n + 1)) * (i + 1), 0, 0]}>
          <mesh position={[0, 0.55, 0]} castShadow>
            <capsuleGeometry args={[0.18, 0.7, 4, 12]} />
            <meshStandardMaterial color={pal.clay} roughness={0.9} />
          </mesh>
          <mesh position={[0, 1.18, 0]} castShadow>
            <sphereGeometry args={[0.14, 16, 12]} />
            <meshStandardMaterial color={pal.clay} roughness={0.9} />
          </mesh>
        </group>
      ))}
    </>
  );
}

const MAX_ENTITIES = 512;

/** Instanced entity tokens, positioned on every rendered frame from the frame bus (no React renders). */
function Entities({ doc, theme }: { doc: ModelDocument; theme: ThemeName }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const conns = useMemo(() => new Map(doc.connections.map((c) => [c.id, c])), [doc.connections]);
  const tint = useMemo(
    () => ({
      normal: new THREE.Color(scenePalette[theme].entity),
      rework: new THREE.Color(colors[theme]["state-blocked"]),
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
      const [x, z] = world(doc.layout, p.x, p.y);
      const onBlock = e.placement.at === "block" ? doc.blocks[e.placement.block] : undefined;
      const y = p.onEdge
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
      castShadow
      frustumCulled={false}
    >
      <boxGeometry args={[0.36, 0.36, 0.36]} />
      <meshStandardMaterial roughness={0.6} />
    </instancedMesh>
  );
}
