import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { colors, type SceneTheme, STATE_TOKEN, type SurfaceRole } from "@torvel/ui";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from "three-mesh-bvh";
import type { Block, BlockState, FloorLayout, ModelDocument, XY } from "../../data/types.ts";
import { useRun } from "../../state/run-store.ts";
import { useSpatial } from "../canvas/spatial-store.ts";
import type { ColourField } from "../colour-by/field.ts";
import { watchColourField } from "../colour-by/live.ts";
import { editPose } from "./agent-edits.ts";
import { editAnimation } from "./agent-fx.ts";
import { floorToWorld } from "./framing.ts";
import { lightPole, lightPosition, machineParts, type Part, type Shape } from "./machine-parts.ts";
import {
  clay,
  glowingClay,
  signalMaterial,
  TINT_STRENGTH,
  TINTED_ROLES,
  tintableClay,
  withTintGlow,
} from "./materials.ts";
import { type LoadedPack, type PackMesh, packGeometry, useMeshPack } from "./mesh-pack.ts";
import { useOutlineTargets } from "./PostFx.tsx";

// BVH raycasting for every mesh (instances raycast through Mesh.prototype.raycast).
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const GEOMETRY = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 20),
  sphere: new THREE.SphereGeometry(0.5, 20, 14),
} as const;
for (const g of Object.values(GEOMETRY)) g.computeBoundsTree();

const isPrimitive = (shape: Shape): shape is keyof typeof GEOMETRY => shape in GEOMETRY;

/** A part's geometry: a unit primitive, or a pack mesh once it has loaded (else null: skip it). */
function geometryOf(shape: Shape, pack: LoadedPack): THREE.BufferGeometry | null {
  return isPrimitive(shape) ? GEOMETRY[shape] : packGeometry(pack, shape);
}

/** The pack meshes a set of shapes needs. */
function packNames(shapes: Iterable<Shape>): PackMesh[] {
  const out = new Set<PackMesh>();
  for (const s of shapes) if (!isPrimitive(s)) out.add(s.split(".")[0] as PackMesh);
  return [...out].sort();
}

const LIGHT_SIZE = 0.22;

export interface MachinePointer {
  readonly pickable: boolean;
  hover(id: string | null): void;
  press(id: string, e: ThreeEvent<PointerEvent>): void;
}

/** Block id of a picked object: an instance index, or a released machine's group. */
function idOf(e: ThreeEvent<PointerEvent | MouseEvent>): string | null {
  const ids = e.object.userData.ids as readonly string[] | undefined;
  if (ids && e.instanceId !== undefined) return ids[e.instanceId] ?? null;
  let o: THREE.Object3D | null = e.object;
  while (o) {
    if (typeof o.userData.blockId === "string") return o.userData.blockId;
    o = o.parent;
  }
  return null;
}

const tmp = {
  m: new THREE.Matrix4(),
  part: new THREE.Matrix4(),
  q: new THREE.Quaternion(),
  e: new THREE.Euler(),
  p: new THREE.Vector3(),
  s: new THREE.Vector3(),
};

function partMatrix(p: Part, out: THREE.Matrix4): THREE.Matrix4 {
  tmp.e.set(p.rotX ?? 0, 0, 0);
  tmp.q.setFromEuler(tmp.e);
  return out.compose(tmp.p.set(...p.pos), tmp.q, tmp.s.set(...p.scale));
}

function placeMatrix(layout: FloorLayout, at: XY, rotation: number, out: THREE.Matrix4) {
  const [x, , z] = floorToWorld(layout, at);
  tmp.e.set(0, (-rotation * Math.PI) / 180, 0);
  tmp.q.setFromEuler(tmp.e);
  return out.compose(tmp.p.set(x, 0, z), tmp.q, tmp.s.set(1, 1, 1));
}

function partsOf(block: Block, w: number, d: number): Part[] {
  const pole = lightPole(block, w, d);
  return pole ? [...machineParts(block, w, d), pole] : machineParts(block, w, d);
}

interface Batch {
  readonly key: string;
  readonly shape: Shape;
  readonly role: SurfaceRole;
  readonly matrices: THREE.Matrix4[];
  readonly ids: string[];
}

const stateColor = (theme: SceneTheme, s: BlockState | undefined) =>
  s ? colors[theme.appearance][STATE_TOKEN[s]] : theme.clay.machineShade;

const STACK_UNIT = 0.22;
const STACK_MAX = 4;

/** The surface colour of a part: clay, or clay tinted by the colour field. */
function partColour(
  theme: SceneTheme,
  role: SurfaceRole,
  tint: string | undefined,
  out: THREE.Color,
) {
  out.set(theme.clay[role]);
  return tint ? out.lerp(tmpColour.set(tint), TINT_STRENGTH[role] ?? 0) : out;
}
const tmpColour = new THREE.Color();

/** One colour field shared by every painter in the scene, computed once per readout. */
type Painter = (field: ColourField) => void;
function usePainters(doc: ModelDocument, theme: SceneTheme) {
  const painters = useRef(new Set<Painter>());
  const last = useRef<ColourField | null>(null);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(
    () =>
      watchColourField("scene", doc, theme.appearance, (field) => {
        last.current = field;
        for (const p of painters.current) p(field);
        invalidate();
      }),
    [doc, theme, invalidate],
  );
  return useCallback((p: Painter) => {
    painters.current.add(p);
    if (last.current) p(last.current);
    return () => {
      painters.current.delete(p);
    };
  }, []);
}

/**
 * Every machine on the floor. Machines nobody is touching are drawn as instanced meshes, one
 * per (shape, role); a hovered, selected, dragged or animating machine is released to its own
 * meshes so it can be outlined, moved and glow without rebuilding the batches every frame.
 * State lights are one instanced mesh whose colours follow the run store (no React renders).
 */
export function Machines({
  doc,
  theme,
  released,
  selected,
  hovered,
  pointer,
}: {
  doc: ModelDocument;
  theme: SceneTheme;
  released: ReadonlySet<string>;
  selected: ReadonlySet<string>;
  hovered: string | null;
  pointer: MachinePointer;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const paint = usePainters(doc, theme);
  const groups = useRef(new Map<string, THREE.Group>());
  const register = useCallback((id: string, g: THREE.Group | null) => {
    if (g) groups.current.set(id, g);
    else groups.current.delete(id);
  }, []);

  const { batches, lights } = useMemo(() => {
    const byKey = new Map<string, Batch>();
    const lightMatrices: THREE.Matrix4[] = [];
    const lightIds: string[] = [];
    for (const id of doc.order) {
      if (released.has(id)) continue;
      const fp = doc.layout.footprints[id];
      const block = doc.blocks[id];
      if (!fp || !block) continue;
      const place = placeMatrix(doc.layout, fp, fp.rotation, new THREE.Matrix4());
      for (const part of partsOf(block, fp.w, fp.d)) {
        const key = `${part.shape}:${part.role}`;
        let b = byKey.get(key);
        if (!b) {
          b = { key, shape: part.shape, role: part.role, matrices: [], ids: [] };
          byKey.set(key, b);
        }
        b.matrices.push(place.clone().multiply(partMatrix(part, tmp.part)));
        b.ids.push(id);
      }
      const light = lightPosition(block, fp.w, fp.d);
      if (light) {
        tmp.part.makeTranslation(...light).scale(tmp.s.setScalar(LIGHT_SIZE));
        lightMatrices.push(place.clone().multiply(tmp.part));
        lightIds.push(id);
      }
    }
    return { batches: [...byKey.values()], lights: { matrices: lightMatrices, ids: lightIds } };
  }, [doc, released]);
  const needs = useMemo(
    () =>
      packNames(
        doc.order.flatMap((id) => {
          const fp = doc.layout.footprints[id];
          const block = doc.blocks[id];
          return fp && block ? partsOf(block, fp.w, fp.d).map((p) => p.shape) : [];
        }),
      ),
    [doc],
  );
  const pack = useMeshPack(needs);

  // Outline targets: meshes of released machines that are selected or hovered.
  useEffect(() => {
    const meshes = (ids: Iterable<string>) => {
      const out: THREE.Object3D[] = [];
      for (const id of ids) {
        groups.current.get(id)?.traverse((o) => {
          if ((o as THREE.Mesh).isMesh && !o.userData.signal) out.push(o);
        });
      }
      return out;
    };
    // Only released machines have their own meshes to outline.
    const own = (id: string) => released.has(id);
    useOutlineTargets.setState({
      selected: meshes([...selected].filter(own)),
      hovered: hovered && own(hovered) && !selected.has(hovered) ? meshes([hovered]) : [],
    });
    invalidate();
  }, [selected, hovered, released, invalidate]);
  useEffect(() => () => useOutlineTargets.setState({ selected: [], hovered: [] }), []);

  const handlers = {
    onPointerMove: (e: ThreeEvent<PointerEvent>) => {
      if (!pointer.pickable) return;
      e.stopPropagation();
      pointer.hover(idOf(e));
    },
    onPointerDown: (e: ThreeEvent<PointerEvent>) => {
      if (e.button !== 0 || !pointer.pickable) return;
      const id = idOf(e);
      if (!id) return;
      e.stopPropagation();
      pointer.press(id, e);
    },
    onClick: (e: ThreeEvent<MouseEvent>) => e.stopPropagation(),
  };

  return (
    <group {...handlers}>
      {batches.map((b) => {
        const geometry = geometryOf(b.shape, pack);
        return geometry ? (
          <Batched
            key={`${b.key}:${b.ids.length}`}
            batch={b}
            geometry={geometry}
            theme={theme}
            paint={paint}
          />
        ) : null;
      })}
      <StateLights ids={lights.ids} matrices={lights.matrices} theme={theme} paint={paint} />
      <Stacks doc={doc} theme={theme} paint={paint} />
      {[...released].map((id) => {
        const fp = doc.layout.footprints[id];
        const block = doc.blocks[id];
        return fp && block ? (
          <Released
            key={id}
            id={id}
            block={block}
            layout={doc.layout}
            theme={theme}
            register={register}
            paint={paint}
            pack={pack}
          />
        ) : null;
      })}
    </group>
  );
}

function Batched({
  batch,
  geometry,
  theme,
  paint,
}: {
  batch: Batch;
  geometry: THREE.BufferGeometry;
  theme: SceneTheme;
  paint(p: Painter): () => void;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  const tinted = TINTED_ROLES.has(batch.role);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m || !tinted) return;
    const c = new THREE.Color();
    return paint((field) => {
      batch.ids.forEach((id, i) => {
        m.setColorAt(i, partColour(theme, batch.role, field.objects.get(id)?.colour, c));
      });
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    });
  }, [batch, theme, tinted, paint]);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    batch.matrices.forEach((mat, i) => {
      m.setMatrixAt(i, mat);
    });
    m.instanceMatrix.needsUpdate = true;
    m.userData.ids = batch.ids;
    m.computeBoundingSphere();
    invalidate();
  }, [batch, invalidate]);
  return (
    <instancedMesh
      ref={ref}
      args={[geometry, undefined, batch.matrices.length]}
      material={tinted ? tintableClay(theme, batch.role) : clay(theme, batch.role)}
      castShadow
      receiveShadow
    />
  );
}

/** Instanced state lights; colours follow the run store's readout without React renders. */
function StateLights({
  ids,
  matrices,
  theme,
  paint: onField,
}: {
  ids: readonly string[];
  matrices: readonly THREE.Matrix4[];
  theme: SceneTheme;
  paint(p: Painter): () => void;
}) {
  // Under an analysis ramp the lights go neutral, so state colour never sits beside it.
  const neutral = useRef(false);
  const ref = useRef<THREE.InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  const material = useMemo(() => signalMaterial(), []);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    matrices.forEach((mat, i) => {
      m.setMatrixAt(i, mat);
    });
    m.instanceMatrix.needsUpdate = true;
    m.userData.signal = true;
    const color = new THREE.Color();
    const paint = () => {
      const blocks = useRun.getState().slow?.blocks;
      ids.forEach((id, i) => {
        const state = neutral.current ? undefined : blocks?.[id]?.state;
        m.setColorAt(i, color.set(stateColor(theme, state)));
      });
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      invalidate();
    };
    paint();
    const offField = onField((field) => {
      const next = field.mode !== "none" && field.mode !== "state";
      if (next !== neutral.current) {
        neutral.current = next;
        paint();
      }
    });
    const offRun = useRun.subscribe((s, prev) => {
      if (s.slow !== prev.slow) paint();
    });
    return () => {
      offField();
      offRun();
    };
  }, [ids, matrices, theme, invalidate, onField]);
  return (
    <instancedMesh
      ref={ref}
      args={[GEOMETRY.sphere, undefined, Math.max(1, matrices.length)]}
      material={material}
      count={matrices.length}
      raycast={noRaycast}
      userData={{ signal: true }}
    />
  );
}

const noRaycast = () => null;

/**
 * One machine on its own meshes: follows live drag overrides and agent-edit animations
 * imperatively (subscriptions and useFrame, no React renders), and glows while an agent edit
 * lands.
 */
function Released({
  id,
  block,
  layout,
  theme,
  register,
  paint: onField,
  pack,
}: {
  id: string;
  block: Block;
  layout: FloorLayout;
  theme: SceneTheme;
  register(id: string, g: THREE.Group | null): void;
  paint(p: Painter): () => void;
  pack: LoadedPack;
}) {
  const fp = layout.footprints[id];
  const group = useRef<THREE.Group>(null);
  const lightRef = useRef<THREE.Mesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  const parts = useMemo(() => (fp ? partsOf(block, fp.w, fp.d) : []), [block, fp]);
  const light = fp ? lightPosition(block, fp.w, fp.d) : null;
  const materials = useMemo(
    () => ({
      machine: withTintGlow(glowingClay(theme, "machine")),
      machineShade: withTintGlow(glowingClay(theme, "machineShade")),
      operator: withTintGlow(glowingClay(theme, "operator")),
      area: glowingClay(theme, "area"),
      conveyor: glowingClay(theme, "conveyor"),
      floor: glowingClay(theme, "floor"),
      light: signalMaterial(),
    }),
    [theme],
  );
  useEffect(
    () => () => {
      for (const m of Object.values(materials)) m.dispose();
    },
    [materials],
  );

  // Base pose, then drag overrides on top.
  useLayoutEffect(() => {
    const g = group.current;
    if (!g || !fp) return;
    register(id, g);
    const apply = (at: XY) => {
      const [x, , z] = floorToWorld(layout, at);
      g.position.set(x, 0, z);
      invalidate();
    };
    apply(useSpatial.getState().overrides[id] ?? fp);
    g.rotation.y = (-fp.rotation * Math.PI) / 180;
    const unsub = useSpatial.subscribe((s, prev) => {
      if (s.overrides !== prev.overrides) apply(s.overrides[id] ?? fp);
    });
    return () => {
      unsub();
      register(id, null);
    };
  }, [id, fp, layout, register, invalidate]);

  // Surface tint and state light colour.
  useLayoutEffect(() => {
    let neutral = false;
    const paint = () => {
      const state = neutral ? undefined : useRun.getState().slow?.blocks[id]?.state;
      materials.light.color.set(stateColor(theme, state));
      invalidate();
    };
    paint();
    const offField = onField((field) => {
      const tint = field.objects.get(id)?.colour;
      partColour(theme, "machine", tint, materials.machine.color);
      partColour(theme, "operator", tint, materials.operator.color);
      partColour(theme, "machineShade", tint, materials.machineShade.color);
      neutral = field.mode !== "none" && field.mode !== "state";
      paint();
    });
    const offRun = useRun.subscribe((s, prev) => {
      if (s.slow !== prev.slow) paint();
    });
    return () => {
      offField();
      offRun();
    };
  }, [id, theme, materials, invalidate, onField]);

  // Agent edit: drop or glide into place, and glow.
  useFrame(() => {
    const g = group.current;
    const anim = editAnimation(id);
    if (!g || !fp || !anim) return;
    const pose = editPose(anim.change, performance.now() - anim.start);
    const from = anim.change.kind === "moved" ? anim.change.from : fp;
    const at = {
      x: from.x + (fp.x - from.x) * pose.progress,
      y: from.y + (fp.y - from.y) * pose.progress,
    };
    const [x, , z] = floorToWorld(layout, at);
    g.position.set(x, pose.lift, z);
    for (const key of ["machine", "machineShade", "operator", "area"] as const)
      materials[key].emissiveIntensity = pose.glow * 0.55;
    if (pose.done) g.position.y = 0;
  });

  return (
    <group ref={group} userData={{ blockId: id }}>
      {parts.map((p, i) => {
        const geometry = geometryOf(p.shape, pack);
        return geometry ? (
          <mesh
            // biome-ignore lint/suspicious/noArrayIndexKey: parts are positional
            key={i}
            geometry={geometry}
            material={materials[p.role]}
            position={[...p.pos]}
            rotation-x={p.rotX ?? 0}
            scale={[...p.scale]}
            castShadow
            receiveShadow
          />
        ) : null;
      })}
      {light && (
        <mesh
          ref={lightRef}
          geometry={GEOMETRY.sphere}
          material={materials.light}
          position={light}
          scale={LIGHT_SIZE}
          userData={{ signal: true }}
          raycast={noRaycast}
        />
      )}
    </group>
  );
}

/** Queue-length stacks ("Colour by: WIP"): a bar per buffer, one entity per step of height. */
function Stacks({
  doc,
  theme,
  paint,
}: {
  doc: ModelDocument;
  theme: SceneTheme;
  paint(p: Painter): () => void;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const capacity = Math.max(1, doc.order.length);
  const material = useMemo(() => tintableClay(theme, "machine"), [theme]);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const c = new THREE.Color();
    const place = new THREE.Matrix4();
    return paint((field) => {
      let n = 0;
      for (const [id, e] of field.objects) {
        const fp = doc.layout.footprints[id];
        if (!fp || e.stack <= 0) continue;
        const h = Math.min(STACK_MAX, e.stack * STACK_UNIT);
        placeMatrix(doc.layout, fp, fp.rotation, place);
        tmp.part.compose(
          tmp.p.set(0, 0.8 + h / 2, 0),
          tmp.q.identity(),
          tmp.s.set(Math.min(0.7, fp.w * 0.3), h, Math.min(0.7, fp.d * 0.3)),
        );
        m.setMatrixAt(n, place.multiply(tmp.part));
        m.setColorAt(n, partColour(theme, "machine", e.colour, c));
        n++;
      }
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    });
  }, [doc, theme, paint]);
  return (
    <instancedMesh
      ref={ref}
      args={[GEOMETRY.box, undefined, capacity]}
      material={material}
      count={0}
      castShadow
      raycast={noRaycast}
      userData={{ signal: true }}
    />
  );
}
