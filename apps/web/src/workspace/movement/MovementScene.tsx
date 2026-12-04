import { useFrame, useThree } from "@react-three/fiber";
import { type Movement, signalLight } from "@torvel/contracts";
import type { SceneTheme } from "@torvel/ui";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { FloorLayout } from "../../data/types.ts";
import { floorToWorld } from "../three/framing.ts";
import { placeAgents, VEHICLE, WALKER, widest } from "./agents.ts";
import { network, space } from "./edit.ts";
import { densityTexture, polygonGeometry, ribbonGeometry, segments, type ToWorld } from "./mesh.ts";
import { readyRun, useMovement, useRunResult } from "./movement-store.ts";

type Pt = readonly [number, number];

/** Heights above the floor, metres: drawn surfaces stack without fighting. */
const Y = { road: 0.012, area: 0.02, density: 0.03, mark: 0.04 } as const;
const WALL = { thick: 0.2, high: 2.4 } as const;

/**
 * Walls, areas and roads drawn for people and vehicles, the walkers and vehicles of the run
 * being played back, its density grid and the signal heads' lights. The same scene on Layout
 * (`flat`: everything a sliver high, seen from above) and in 3D.
 */
export function MovementScene({
  movement,
  layout,
  theme,
  flat = false,
}: {
  movement: Movement;
  layout: Pick<FloorLayout, "width" | "depth">;
  theme: SceneTheme;
  flat?: boolean;
}) {
  const world: ToWorld = useMemo(
    () => (p) => {
      const [x, , z] = floorToWorld(layout, { x: p[0], y: p[1] });
      return [x, z];
    },
    [layout],
  );
  const invalidate = useThree((s) => s.invalidate);
  // A seek or a new run redraws a canvas that renders on demand.
  useEffect(() => useMovement.subscribe(() => invalidate()), [invalidate]);
  if (!movement.pedestrians && !movement.traffic) return null;
  return (
    <group>
      <Roads movement={movement} world={world} theme={theme} />
      <Areas movement={movement} world={world} theme={theme} />
      <Walls movement={movement} world={world} theme={theme} flat={flat} />
      <Density world={world} />
      <SignalHeads movement={movement} world={world} theme={theme} flat={flat} />
      <Agents world={world} theme={theme} flat={flat} />
    </group>
  );
}

function Walls({
  movement,
  world,
  theme,
  flat,
}: {
  movement: Movement;
  world: ToWorld;
  theme: SceneTheme;
  flat: boolean;
}) {
  const pieces = useMemo(
    () => space(movement).walls.flatMap((w) => segments(w, world)),
    [movement, world],
  );
  const mesh = useRef<THREE.InstancedMesh>(null);
  const high = flat ? Y.mark : WALL.high;
  useLayoutEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const o = new THREE.Object3D();
    pieces.forEach((p, i) => {
      o.position.set(p.x, high / 2, p.z);
      o.rotation.set(0, p.angle, 0);
      o.scale.set(p.length + WALL.thick, high, WALL.thick);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.count = pieces.length;
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
  }, [pieces, high]);
  if (pieces.length === 0) return null;
  return (
    <instancedMesh
      key={pieces.length}
      ref={mesh}
      args={[undefined, undefined, pieces.length]}
      castShadow={!flat}
      receiveShadow
    >
      <boxGeometry />
      <meshStandardMaterial color={theme.movement.wall} roughness={0.9} />
    </instancedMesh>
  );
}

function Flat({
  geometry,
  color,
  opacity,
}: {
  geometry: THREE.BufferGeometry;
  color: string;
  opacity: number;
}) {
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} receiveShadow renderOrder={1}>
      <meshBasicMaterial
        color={color}
        transparent={opacity < 1}
        opacity={opacity}
        depthWrite={opacity >= 1}
        side={THREE.DoubleSide}
        // A centimetre above the grid is lost to depth precision across a 200 m site; the offset
        // keeps roads and areas in front of the grid lines.
        polygonOffset
        polygonOffsetFactor={-1}
        polygonOffsetUnits={-4}
      />
    </mesh>
  );
}

function Areas({
  movement,
  world,
  theme,
}: {
  movement: Movement;
  world: ToWorld;
  theme: SceneTheme;
}) {
  const s = space(movement);
  const shapes = useMemo(
    () => [
      ...s.areas.map((a) => ({
        key: `a:${a.id}`,
        g: polygonGeometry(a.polygon, world, Y.area),
        color: theme.movement.area[a.kind],
      })),
      ...s.sources.map((x) => ({
        key: `s:${x.id}`,
        g: polygonGeometry(x.polygon, world, Y.area),
        color: theme.movement.area.source,
      })),
      ...s.counters.map((c) => ({
        key: `c:${c.id}`,
        g: ribbonGeometry([c.from, c.to], 0.15, world, Y.mark),
        color: theme.movement.area.source,
      })),
    ],
    [s.areas, s.sources, s.counters, world, theme],
  );
  return (
    <>
      {shapes.map((x) => (
        <Flat
          key={x.key}
          geometry={x.g}
          color={x.color}
          opacity={x.key.startsWith("c:") ? 1 : 0.32}
        />
      ))}
    </>
  );
}

function Roads({
  movement,
  world,
  theme,
}: {
  movement: Movement;
  world: ToWorld;
  theme: SceneTheme;
}) {
  const roads = network(movement).roads;
  const shapes = useMemo(
    () =>
      roads.flatMap((r) => [
        {
          key: `r:${r.id}`,
          g: ribbonGeometry(r.points, r.lanes * r.laneWidth, world, Y.road),
          color: theme.movement.road,
        },
        // The edge line on the driver's left marks the direction of travel.
        {
          key: `e:${r.id}`,
          g: ribbonGeometry(
            offset(r.points, (r.lanes * r.laneWidth) / 2 - 0.1),
            0.12,
            world,
            Y.road + 0.002,
          ),
          color: theme.movement.roadEdge,
        },
      ]),
    [roads, world, theme],
  );
  return (
    <>
      {shapes.map((x) => (
        <Flat key={x.key} geometry={x.g} color={x.color} opacity={1} />
      ))}
    </>
  );
}

/** A polyline moved `d` metres to its left (screen y down: the side of +normal). */
function offset(points: readonly Pt[], d: number): Pt[] {
  return points.map((p, i) => {
    const a = points[Math.max(0, i - 1)] as Pt;
    const b = points[Math.min(points.length - 1, i + 1)] as Pt;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [p[0] + ((b[1] - a[1]) / len) * d, p[1] - ((b[0] - a[0]) / len) * d];
  });
}

function SignalHeads({
  movement,
  world,
  theme,
  flat,
}: {
  movement: Movement;
  world: ToWorld;
  theme: SceneTheme;
  flat: boolean;
}) {
  const n = network(movement);
  const heads = useMemo(
    () =>
      n.roads.flatMap((r) => {
        if (r.end.kind !== "signal") return [];
        const signalId = r.end.signal;
        const signal = n.signals.find((x) => x.id === signalId);
        const [x, z] = world(r.points[r.points.length - 1] as Pt);
        return signal ? [{ road: r.id, signal, x, z }] : [];
      }),
    [n.roads, n.signals, world],
  );
  const mesh = useRef<THREE.InstancedMesh>(null);
  const colors = useMemo(
    () => ({
      green: new THREE.Color(theme.movement.signal.green),
      amber: new THREE.Color(theme.movement.signal.amber),
      red: new THREE.Color(theme.movement.signal.red),
      off: new THREE.Color(theme.movement.roadEdge),
    }),
    [theme],
  );
  useLayoutEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const o = new THREE.Object3D();
    heads.forEach((h, i) => {
      o.position.set(h.x, flat ? Y.mark : 3, h.z);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
  }, [heads, flat]);
  useFrame(() => {
    const m = mesh.current;
    if (!m) return;
    const run = readyRun();
    heads.forEach((h, i) => {
      m.setColorAt(i, run ? colors[signalLight(h.signal, h.road, run.tMs)] : colors.off);
    });
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });
  if (heads.length === 0) return null;
  return (
    <instancedMesh key={heads.length} ref={mesh} args={[undefined, undefined, heads.length]}>
      <sphereGeometry args={[0.7, 16, 12]} />
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}

function Density({ world }: { world: ToWorld }) {
  const on = useMovement((s) => s.density);
  const grid = useRunResult()?.pedestrians?.density;
  const values = grid?.meanPerM2;
  const plane = useMemo(() => {
    if (!grid || !values) return null;
    const scale = Math.max(0.25, ...values);
    const tex = densityTexture(values, grid.nx, grid.ny, scale);
    const x1 = grid.minX + grid.nx * grid.cell;
    const y1 = grid.minY + grid.ny * grid.cell;
    const corners: Pt[] = [
      [grid.minX, grid.minY],
      [x1, grid.minY],
      [x1, y1],
      [grid.minX, y1],
    ];
    const pos = corners.flatMap((p) => {
      const [x, z] = world(p);
      return [x, Y.density, z];
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    return { g, tex };
  }, [grid, values, world]);
  useEffect(
    () => () => {
      plane?.g.dispose();
      plane?.tex.dispose();
    },
    [plane],
  );
  if (!on || !plane) return null;
  return (
    <mesh geometry={plane.g} renderOrder={2}>
      <meshBasicMaterial
        map={plane.tex}
        transparent
        depthWrite={false}
        side={THREE.DoubleSide}
        toneMapped={false}
      />
    </mesh>
  );
}

function Agents({ world, theme, flat }: { world: ToWorld; theme: SceneTheme; flat: boolean }) {
  const result = useRunResult();
  const walkerLog = result?.pedestrians?.track;
  const vehicleLog = result?.traffic?.track;
  const walkerCap = useMemo(() => widest(walkerLog), [walkerLog]);
  const vehicleCap = useMemo(() => widest(vehicleLog), [vehicleLog]);
  const walkers = useRef<THREE.InstancedMesh>(null);
  const vehicles = useRef<THREE.InstancedMesh>(null);
  useFrame(() => {
    const run = readyRun();
    if (!run) return;
    const w = walkers.current;
    if (w && walkerLog)
      placeAgents(w, walkerLog, run.tMs, world, {
        y: flat ? Y.mark : WALKER.high / 2,
        heading: false,
      });
    const v = vehicles.current;
    if (v && vehicleLog)
      placeAgents(v, vehicleLog, run.tMs, world, {
        y: flat ? Y.mark : VEHICLE.high / 2,
        heading: true,
      });
  });

  return (
    <>
      {walkerCap > 0 && (
        <instancedMesh
          key={`w${walkerCap}`}
          ref={walkers}
          args={[undefined, undefined, walkerCap]}
          castShadow={!flat}
        >
          <cylinderGeometry args={[WALKER.radius, WALKER.radius, flat ? 0.02 : WALKER.high, 12]} />
          <meshStandardMaterial color={theme.movement.walker} roughness={0.8} />
        </instancedMesh>
      )}
      {vehicleCap > 0 && (
        <instancedMesh
          key={`v${vehicleCap}`}
          ref={vehicles}
          args={[undefined, undefined, vehicleCap]}
          castShadow={!flat}
        >
          <boxGeometry args={[VEHICLE.length, flat ? 0.02 : VEHICLE.high, VEHICLE.wide]} />
          <meshStandardMaterial color={theme.movement.vehicle} roughness={0.6} />
        </instancedMesh>
      )}
    </>
  );
}
