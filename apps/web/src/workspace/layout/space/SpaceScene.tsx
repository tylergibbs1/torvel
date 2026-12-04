import { useThree } from "@react-three/fiber";
import type { LevelId, SpaceMarkup, Underlay, Wall } from "@torvel/contracts";
import type { SceneTheme } from "@torvel/ui";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { beltPolyline } from "../../../data/belt-geometry.ts";
import { elevationOf } from "../../../data/space.ts";
import type { FloorLayout } from "../../../data/types.ts";
import { polygonGeometry, ribbonGeometry, segments, type ToWorld } from "../../movement/mesh.ts";
import { floorToWorld } from "../../three/framing.ts";
import { SURFACE } from "../../three/motion/place.ts";
import { setOutlineTargets } from "../../three/PostFx.tsx";
import { spaceRefId } from "./edit.ts";
import { AISLE_HALF, segmentsOn } from "./hit.ts";
import { usePlanPicture } from "./plan-image.ts";

type Pt = readonly [number, number];

/** Heights above a floor, metres: drawn surfaces stack without fighting. */
const Y = { plan: 0.004, area: 0.016, aisle: 0.024, mark: 0.04, belt: 0.05 } as const;
/** Belt frame showing past each side of the running surface, metres. */
const BELT_FRAME = 0.08;
/** A lift shaft's side, metres. */
const SHAFT = 1.6;

/**
 * Levels, floor plans, aisles, lifts, walls and areas. On Layout (`flat`) only the level being
 * drawn on shows, a sliver high and seen from above; in 3D every level stands at its elevation
 * on a translucent slab, lifts rise between them and walls stand at their height.
 */
export function SpaceScene({
  space,
  layout,
  theme,
  flat = false,
  shown = null,
  selection,
  hovered = null,
}: {
  space: SpaceMarkup;
  layout: Pick<FloorLayout, "width" | "depth" | "footprints">;
  theme: SceneTheme;
  flat?: boolean;
  shown?: LevelId | null;
  selection: readonly string[];
  /** The object under the pointer in 3D; its belt is outlined like a hovered machine. */
  hovered?: string | null;
}) {
  const world: ToWorld = useMemo(
    () => (p) => {
      const [x, , z] = floorToWorld(layout, { x: p[0], y: p[1] });
      return [x, z];
    },
    [layout],
  );
  const levels: (LevelId | null)[] = flat ? [shown] : [null, ...space.levels.map((l) => l.id)];
  // Layout outlines the selection in its SVG layer; 3D fills it with the accent.
  const selected = new Set(flat ? [] : selection);
  return (
    <group>
      {levels.map((level) => (
        <group
          key={level ?? "ground"}
          position={[0, flat ? 0 : elevationOf(space.levels, level ?? undefined), 0]}
        >
          {!flat && level !== null && (
            <Slab
              space={space}
              footprints={layout.footprints}
              level={level}
              world={world}
              theme={theme}
            />
          )}
          {space.underlays
            .filter((u) => (u.level ?? null) === level)
            .map((u) => (
              <Plan key={`${u.asset}#${u.page ?? 0}`} underlay={u} world={world} />
            ))}
          <Areas space={space} level={level} world={world} theme={theme} selected={selected} />
          <Aisles space={space} level={level} world={world} theme={theme} selected={selected} />
          <Belts
            space={space}
            level={level}
            world={world}
            theme={theme}
            selected={selected}
            hovered={hovered}
            flat={flat}
          />
          <Walls
            walls={space.walls.filter((w) => (w.level ?? null) === level)}
            world={world}
            theme={theme}
            flat={flat}
            selected={selected}
          />
        </group>
      ))}
      {!flat && <Shafts space={space} world={world} theme={theme} selected={selected} />}
    </group>
  );
}

function Flat({
  geometry,
  color,
  opacity,
  ref,
}: {
  geometry: THREE.BufferGeometry;
  color: string;
  opacity: number;
  ref?: (mesh: THREE.Mesh | null) => void;
}) {
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh {...(ref ? { ref } : {})} geometry={geometry} receiveShadow renderOrder={1}>
      <meshBasicMaterial
        color={color}
        transparent={opacity < 1}
        opacity={opacity}
        depthWrite={opacity >= 1}
        side={THREE.DoubleSide}
        polygonOffset
        polygonOffsetFactor={-1}
        polygonOffsetUnits={-4}
      />
    </mesh>
  );
}

/** A floor plan picture lying on its level; nothing while it loads or when it cannot. */
function Plan({ underlay, world }: { underlay: Underlay; world: ToWorld }) {
  const picture = usePlanPicture(underlay.asset, underlay.page);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (picture.kind === "ready") invalidate();
  }, [picture, invalidate]);
  if (picture.kind !== "ready") return null;
  const w = picture.units.w * underlay.metresPerUnit;
  const h = picture.units.h * underlay.metresPerUnit;
  const [cx, cz] = world([underlay.x + w / 2, underlay.y + h / 2]);
  return (
    <mesh position={[cx, Y.plan, cz]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={0}>
      <planeGeometry args={[w, h]} />
      <meshBasicMaterial
        map={picture.texture}
        transparent
        opacity={underlay.opacity}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-1}
        polygonOffsetUnits={-2}
      />
    </mesh>
  );
}

/** Corners of everything drawn or standing on `level`, for its slab. */
function cornersOn(
  space: SpaceMarkup,
  footprints: FloorLayout["footprints"],
  level: LevelId,
): Pt[] {
  const on = (l: string | undefined) => l === level;
  return [
    ...space.walls.filter((w) => on(w.level)).flatMap((w) => w.points),
    ...space.areas.filter((a) => on(a.level)).flatMap((a) => a.polygon),
    ...space.networks.flatMap((n) => n.nodes.filter((x) => on(x.level))),
    ...Object.values(footprints)
      .filter((f) => on(f.level))
      .flatMap((f) => [
        { x: f.x - f.w / 2, y: f.y - f.d / 2 },
        { x: f.x + f.w / 2, y: f.y + f.d / 2 },
      ]),
  ].map((p): Pt => [p.x, p.y]);
}

/** An upper level's floor: a translucent slab under what is drawn on it, a metre beyond. */
function Slab({
  space,
  footprints,
  level,
  world,
  theme,
}: {
  space: SpaceMarkup;
  footprints: FloorLayout["footprints"];
  level: LevelId;
  world: ToWorld;
  theme: SceneTheme;
}) {
  const shape = useMemo(() => {
    const pts = cornersOn(space, footprints, level);
    if (pts.length === 0) return null;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const [x0, x1] = [Math.min(...xs) - 1, Math.max(...xs) + 1];
    const [y0, y1] = [Math.min(...ys) - 1, Math.max(...ys) + 1];
    const square: Pt[] = [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ];
    return {
      floor: polygonGeometry(square, world, 0),
      // Its edge, so the floor reads as one even where little is drawn on it.
      edge: ribbonGeometry([...square, square[0] as Pt], 0.08, world, Y.mark),
    };
  }, [space, footprints, level, world]);
  if (!shape) return null;
  return (
    <>
      <Flat geometry={shape.floor} color={theme.space.slab} opacity={0.6} />
      <Flat geometry={shape.edge} color={theme.space.aisleEdge} opacity={1} />
    </>
  );
}

function Areas({
  space,
  level,
  world,
  theme,
  selected,
}: {
  space: SpaceMarkup;
  level: LevelId | null;
  world: ToWorld;
  theme: SceneTheme;
  selected: ReadonlySet<string>;
}) {
  const shapes = useMemo(
    () =>
      space.areas
        .filter((a) => (a.level ?? null) === level)
        .map((a) => ({
          id: spaceRefId({ kind: "area", id: a.id }),
          g: polygonGeometry(
            a.polygon.map((p): Pt => [p.x, p.y]),
            world,
            Y.area,
          ),
          color: theme.space.area[a.rule.kind],
        })),
    [space.areas, level, world, theme],
  );
  return (
    <>
      {shapes.map((s) => (
        <Flat
          key={s.id}
          geometry={s.g}
          color={selected.has(s.id) ? theme.outline.occluded : s.color}
          opacity={theme.space.areaOpacity}
        />
      ))}
    </>
  );
}

function Aisles({
  space,
  level,
  world,
  theme,
  selected,
}: {
  space: SpaceMarkup;
  level: LevelId | null;
  world: ToWorld;
  theme: SceneTheme;
  selected: ReadonlySet<string>;
}) {
  const shapes = useMemo(
    () =>
      segmentsOn(space, level).flatMap((s) => {
        const id = spaceRefId({ kind: "segment", network: s.network, id: s.id });
        if (s.kind === "lift") {
          const foot = s.points[0] as Pt;
          const half = SHAFT / 2;
          const square: Pt[] = [
            [foot[0] - half, foot[1] - half],
            [foot[0] + half, foot[1] - half],
            [foot[0] + half, foot[1] + half],
            [foot[0] - half, foot[1] + half],
          ];
          return [{ key: id, id, g: polygonGeometry(square, world, Y.aisle), lift: true }];
        }
        const out = [{ key: id, id, g: aisleGeometry(s.points, world), lift: false }];
        // A one-way aisle carries its direction as a line along its left edge.
        if (s.oneWay)
          out.push({
            key: `${id}:edge`,
            id,
            g: ribbonGeometry(leftEdge(s.points, AISLE_HALF - 0.1), 0.12, world, Y.mark),
            lift: false,
          });
        return out;
      }),
    [space, level, world],
  );
  return (
    <>
      {shapes.map((s) => (
        <Flat
          key={s.key}
          geometry={s.g}
          color={
            selected.has(s.id)
              ? theme.outline.occluded
              : s.lift
                ? theme.space.lift
                : s.key.endsWith(":edge")
                  ? theme.space.aisleEdge
                  : theme.space.aisle
          }
          opacity={s.lift ? 0.8 : 1}
        />
      ))}
    </>
  );
}

/**
 * An aisle's floor: one rectangle per straight piece, each running half an aisle past its ends,
 * so corners come out square and full width.
 */
function aisleGeometry(points: readonly Pt[], world: ToWorld): THREE.BufferGeometry {
  const pos: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Pt;
    const b = points[i] as Pt;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const [ux, uy] = [(dx / len) * AISLE_HALF, (dy / len) * AISLE_HALF];
    const corner = (p: Pt, along: number, side: number) =>
      world([p[0] + ux * along - uy * side, p[1] + uy * along + ux * side]);
    const q = [corner(a, -1, -1), corner(b, 1, -1), corner(b, 1, 1), corner(a, -1, 1)];
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const c = q[k] as readonly [number, number];
      pos.push(c[0], Y.aisle, c[1]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/** The polyline moved `d` metres to its left (the side a mover's left hand is on). */
function leftEdge(points: readonly Pt[], d: number): Pt[] {
  return points.map((p, i) => {
    const a = points[Math.max(0, i - 1)] as Pt;
    const b = points[Math.min(points.length - 1, i + 1)] as Pt;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    return [p[0] + (dy / len) * d, p[1] - (dx / len) * d];
  });
}

function Walls({
  walls,
  world,
  theme,
  flat,
  selected,
}: {
  walls: readonly Wall[];
  world: ToWorld;
  theme: SceneTheme;
  flat: boolean;
  selected: ReadonlySet<string>;
}) {
  const pieces = useMemo(
    () =>
      walls.flatMap((w) =>
        segments(
          w.points.map((p): Pt => [p.x, p.y]),
          world,
        ).map((p) => ({
          ...p,
          thick: w.thickness,
          high: flat ? Y.mark : w.height,
          on: selected.has(spaceRefId({ kind: "wall", id: w.id })),
        })),
      ),
    [walls, world, flat, selected],
  );
  // One batch per colour: a material keeps the colour it was built with.
  return (
    <>
      <WallBatch pieces={pieces.filter((p) => !p.on)} color={theme.movement.wall} flat={flat} />
      <WallBatch pieces={pieces.filter((p) => p.on)} color={theme.outline.occluded} flat={flat} />
    </>
  );
}

type WallPiece = ReturnType<typeof segments>[number] & { thick: number; high: number };

function WallBatch({
  pieces,
  color,
  flat,
}: {
  pieces: readonly WallPiece[];
  color: string;
  flat: boolean;
}) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const o = new THREE.Object3D();
    pieces.forEach((p, i) => {
      o.position.set(p.x, p.high / 2, p.z);
      o.rotation.set(0, p.angle, 0);
      o.scale.set(p.length + p.thick, p.high, p.thick);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.count = pieces.length;
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
  }, [pieces]);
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
      <meshStandardMaterial color={color} roughness={0.9} />
    </instancedMesh>
  );
}

/** Lift shafts standing between the levels they join (3D only). */
function Shafts({
  space,
  world,
  theme,
  selected,
}: {
  space: SpaceMarkup;
  world: ToWorld;
  theme: SceneTheme;
  selected: ReadonlySet<string>;
}) {
  const shafts = space.networks.flatMap((n) =>
    n.segments.flatMap((s) => {
      if (s.kind !== "lift") return [];
      const a = n.nodes.find((x) => x.id === s.from);
      const b = n.nodes.find((x) => x.id === s.to);
      if (!a || !b) return [];
      const za = elevationOf(space.levels, a.level);
      const zb = elevationOf(space.levels, b.level);
      const [x, z] = world([a.x, a.y]);
      return [
        {
          id: spaceRefId({ kind: "segment", network: n.id, id: s.id }),
          x,
          z,
          bottom: Math.min(za, zb),
          high: Math.max(0.1, Math.abs(zb - za)),
        },
      ];
    }),
  );
  return (
    <>
      {shafts.map((s) => (
        <mesh key={s.id} position={[s.x, s.bottom + s.high / 2, s.z]} castShadow>
          <boxGeometry args={[SHAFT, s.high, SHAFT]} />
          <meshStandardMaterial
            color={selected.has(s.id) ? theme.outline.occluded : theme.space.lift}
            transparent
            opacity={0.45}
            roughness={0.8}
          />
        </mesh>
      ))}
    </>
  );
}

/**
 * Conveyor belts drawn in Layout: the frame, then the running surface on it. Items ride the
 * same centre line (three/motion/place.ts), so what moves follows what is drawn; in 3D the belt
 * runs at the height items ride at, and a selected or hovered belt is outlined (seen through
 * whatever stands in front) the way a machine is.
 */
function Belts({
  space,
  level,
  world,
  theme,
  selected,
  hovered,
  flat,
}: {
  space: SpaceMarkup;
  level: LevelId | null;
  world: ToWorld;
  theme: SceneTheme;
  selected: ReadonlySet<string>;
  hovered: string | null;
  flat: boolean;
}) {
  const meshes = useRef(new Map<string, THREE.Mesh>());
  const invalidate = useThree((s) => s.invalidate);
  const y = flat ? Y.belt : SURFACE.conveyor - 0.01;
  const shapes = useMemo(
    () =>
      space.belts
        .filter((b) => (b.level ?? null) === level)
        .flatMap((b) => {
          const line = beltPolyline(b).map((p): Pt => [p.x, p.y]);
          return [
            {
              key: `${b.id}:frame`,
              id: b.id,
              g: ribbonGeometry(line, b.width + 2 * BELT_FRAME, world, y - 0.004),
              frame: true,
            },
            {
              key: b.id,
              id: b.id,
              g: ribbonGeometry(line, b.width, world, y),
              frame: false,
            },
          ];
        }),
    [space, level, world, y],
  );
  const key = `belts:${level ?? "ground"}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: new shapes mount new meshes, read from the ref map.
  useEffect(() => {
    if (flat) return;
    const of = (id: string) => {
      const m = meshes.current.get(id);
      return m ? [m] : [];
    };
    setOutlineTargets(key, {
      selected: [...selected].flatMap(of),
      hovered: hovered && !selected.has(hovered) ? of(hovered) : [],
    });
    invalidate();
  }, [key, flat, selected, hovered, shapes, invalidate]);
  useEffect(() => () => setOutlineTargets(key, null), [key]);
  return (
    <>
      {shapes.map((s) => (
        <Flat
          key={s.key}
          // The running surface's key is its belt's id: that mesh is the one outlined.
          ref={(m) => {
            if (m) meshes.current.set(s.key, m);
            else meshes.current.delete(s.key);
          }}
          geometry={s.g}
          color={
            selected.has(s.id) && s.frame
              ? theme.outline.occluded
              : s.frame
                ? theme.space.beltFrame
                : theme.space.belt
          }
          opacity={1}
        />
      ))}
    </>
  );
}
