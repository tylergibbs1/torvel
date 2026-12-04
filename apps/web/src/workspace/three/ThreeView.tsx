import { Canvas, type RootState, useThree } from "@react-three/fiber";
import { SCENE_THEMES } from "@torvel/ui";
import { type MouseEvent, type PointerEvent, useCallback, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { XY } from "../../data/types.ts";
import { useDoc, useModelStore } from "../../state/model-store.ts";
import { useRun } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { useViewLayout } from "../../state/view-layout.ts";
import { usePendingBlockIds } from "../agent/pending.ts";
import { cameraCommands } from "../canvas/camera-bus.ts";
import { EmptyView } from "../canvas/EmptyView.tsx";
import { beginMove } from "../canvas/move-gesture.ts";
import { ObjectList } from "../canvas/ObjectList.tsx";
import { OverlayLayout } from "../canvas/OverlayLayout.tsx";
import {
  HoverPill,
  ShortcutHud,
  SnapChip,
  ToolHint,
  usePolicy,
  useSnapKeys,
} from "../canvas/overlays.tsx";
import { SceneDock } from "../canvas/SceneDock.tsx";
import { effectiveTier, useSpatial } from "../canvas/spatial-store.ts";
import { ColourLegend } from "../colour-by/ColourBy.tsx";
import { findCommand, useCommands } from "../commands.tsx";
import { runCommand } from "../dispatch.ts";
import { AgentPlaybackCard } from "../dynamics/AgentPlaybackCard.tsx";
import { AgentsLayer } from "../dynamics/AgentsLayer.tsx";
import { levelFloors } from "../layout/space/levels.ts";
import { SpaceScene } from "../layout/space/SpaceScene.tsx";
import { PlaybackCard } from "../movement/MovementOverlays.tsx";
import { MovementScene } from "../movement/MovementScene.tsx";
import { usePlaying } from "../movement/movement-store.ts";
import { RailScene } from "../rail/RailScene.tsx";
import { animateRevision, useAgentFx } from "./agent-fx.ts";
import { CameraRig } from "./CameraRig.tsx";
import { FlowRibbons } from "./FieldOverlays.tsx";
import { FrameDriver } from "./FrameDriver.tsx";
import { FrameTimings } from "./FrameTimings.tsx";
import { detectTier, pixelRatio } from "./frame-policy.ts";
import { worldToFloor } from "./framing.ts";
import { Machines } from "./Machines.tsx";
import { MeshCredits } from "./MeshCredits.tsx";
import { PostFx } from "./PostFx.tsx";
import { buildPickIndex, pickBlock, pickBoxes, type Ray } from "./pick.ts";
import { Entities, FloorBase, Paths, PendingOutlines, SceneLights } from "./Scene.tsx";
import { LabelProjector, SceneLabelLayer, useLabelRig } from "./SceneLabels.tsx";
import { ShaderGrid, useGridMaterial } from "./ShaderGrid.tsx";
import { StorageDevices } from "./StorageDevices.tsx";
import { WalkingUnits } from "./WalkingUnits.tsx";

const SCENE_TIMINGS = ["projectOpen", "view3d"] as const;
const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const hit = new THREE.Vector3();

/** The pointer ray through the scene camera at a client position. */
function rayAt(state: RootState, clientX: number, clientY: number): Ray {
  const rect = state.gl.domElement.getBoundingClientRect();
  ndc.set(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1,
  );
  ray.setFromCamera(ndc, state.camera);
  const { origin: o, direction: d } = ray.ray;
  return { origin: [o.x, o.y, o.z], dir: [d.x, d.y, d.z] };
}

/** Floor point under a client position, through the scene camera; null above the horizon. */
function floorAt(state: RootState, clientX: number, clientY: number): XY | null {
  rayAt(state, clientX, clientY);
  return ray.ray.intersectPlane(ground, hit) ? { x: hit.x, y: hit.z } : null;
}

/** A pointer travel under this many pixels between press and release is a click. */
const CLICK_SLOP = 4;

/**
 * The 3D view: the same objects as the plan and the flowchart (selection is shared by id),
 * lit as matte clay, with run entities animated from the frame bus. Overlays (dock, hover
 * pill, snapping chip, shortcut card) sit in a pointer-transparent band over an isolated canvas.
 */
export function ThreeView() {
  const doc = useDoc();
  const store = useModelStore();
  const themeName = useUi((s) => s.theme);
  const theme = SCENE_THEMES[themeName];
  const selection = useUi((s) => s.selection);
  const interaction = useSpatial((s) => s.interaction.scene);
  const labels = useSpatial((s) => s.labels);
  const projection = useSpatial((s) => s.projection);
  const tier = useSpatial(effectiveTier);
  const split = useViewLayout((s) => s.split);
  const agentIds = useAgentFx((s) => s.ids);
  const running = useRun((s) => s.slow?.status === "running");
  const policy = usePolicy("scene");
  const commands = useCommands();
  const r3f = useRef<RootState | null>(null);
  const grid = useGridMaterial(theme, doc.layout);
  const rig = useLabelRig();

  const hovered = interaction.kind === "hovering" ? interaction.id : null;
  const playing = usePlaying();
  const pendingIds = usePendingBlockIds();
  const moving = interaction.kind === "moving" ? interaction.ids : null;
  const selected = useMemo(
    () => new Set(selection.filter((id) => doc.layout.footprints[id])),
    [selection, doc.layout.footprints],
  );
  const released = useMemo(() => {
    const out = new Set(selected);
    if (hovered) out.add(hovered);
    for (const id of agentIds) out.add(id);
    for (const id of moving ?? []) out.add(id);
    return out;
  }, [selected, hovered, agentIds, moving]);

  useSnapKeys(interaction.kind === "moving" || interaction.kind === "placing");

  // A revision someone else made: animate what moved on the floor, and follow it if asked.
  useEffect(
    () =>
      store.subscribe((s, prev) => {
        if (s.project.revision === prev.project.revision) return;
        if (s.history.present === prev.history.present || s.history.past.length > 0) return;
        const ids = animateRevision(prev.history.present, s.history.present);
        if (ids.length && useSpatial.getState().followAgent)
          cameraCommands.emit({ type: "frame-ids", ids });
      }),
    [store],
  );

  // Hover and press pick machines with the pure ray/box index (pick.ts), not a GPU or scene
  // raycast: what hover outlines is exactly what a press selects.
  const pickIndex = useMemo(() => buildPickIndex(pickBoxes(doc)), [doc]);
  // Each level's machines stand on its floor.
  const floors = useMemo(() => levelFloors(doc), [doc]);
  const pressAt = useRef<{ x: number; y: number; hit: boolean } | null>(null);
  const onCanvas = (e: { target: EventTarget }) => {
    const state = r3f.current;
    return state !== null && e.target === state.gl.domElement ? state : null;
  };
  const onPointerMove = (e: PointerEvent) => {
    const state = onCanvas(e);
    if (!state) return;
    const at = rayAt(state, e.clientX, e.clientY);
    if (ray.ray.intersectPlane(ground, hit)) grid.setCursor(hit.x, hit.z);
    const id = policy.pickable ? pickBlock(pickIndex, at) : null;
    useSpatial.getState().dispatch("scene", { type: "hover", id });
    state.invalidate();
  };
  const onPointerDown = (e: PointerEvent) => {
    const state = onCanvas(e);
    if (!state || e.button !== 0) return;
    const id = policy.pickable ? pickBlock(pickIndex, rayAt(state, e.clientX, e.clientY)) : null;
    pressAt.current = { x: e.clientX, y: e.clientY, hit: id !== null };
    if (id === null) return;
    const layout = store.getState().history.present.layout;
    const toFloor = (cx: number, cy: number) => {
      const w = floorAt(state, cx, cy);
      return w ? worldToFloor(layout, w.x, w.y) : null;
    };
    const start = toFloor(e.clientX, e.clientY);
    if (!start) return;
    beginMove({
      canvas: "scene",
      store,
      id,
      client: { x: e.clientX, y: e.clientY },
      floor: start,
      additive: e.shiftKey || e.metaKey || e.ctrlKey,
      toFloor,
    });
  };
  const onClick = (e: MouseEvent) => {
    const down = pressAt.current;
    pressAt.current = null;
    if (!onCanvas(e) || !down || down.hit) return;
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < CLICK_SLOP)
      useUi.getState().select([]);
  };

  const onCreated = useCallback((state: RootState) => {
    r3f.current = state;
    const gl = state.gl.getContext();
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
    useSpatial.getState().setDetectedTier(detectTier(renderer, navigator.hardwareConcurrency ?? 8));
  }, []);

  const onDrag = useCallback(
    (dragging: boolean) =>
      useSpatial.getState().dispatch("scene", { type: dragging ? "camera-start" : "camera-end" }),
    [],
  );

  const single = selected.size === 1 ? [...selected][0] : undefined;
  const duplicate = findCommand(commands, "edit.duplicate");
  const remove = findCommand(commands, "edit.delete");

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: pointer picking on the canvas surface; the object list and keymap are the keyboard path
    // biome-ignore lint/a11y/useKeyWithClickEvents: a click on empty floor deselects; Escape (keymap) does it from the keyboard
    <div
      className="group/scene relative isolate h-full w-full overflow-hidden"
      data-handle="view:3d"
      data-labels={policy.labels}
      data-popover={policy.popover}
      style={{ cursor: policy.cursor === "default" ? undefined : policy.cursor }}
      onPointerMove={onPointerMove}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onPointerLeave={() => useSpatial.getState().dispatch("scene", { type: "hover", id: null })}
      onContextMenu={(e) => e.preventDefault()}
    >
      <Canvas
        frameloop="never"
        shadows
        flat
        dpr={pixelRatio(tier, typeof devicePixelRatio === "number" ? devicePixelRatio : 1)}
        gl={{ antialias: false, stencil: false, powerPreference: "high-performance" }}
        onCreated={onCreated}
      >
        <FrameDriver
          running={running}
          animating={hovered !== null || agentIds.length > 0 || playing}
          tier={tier}
        />
        <FrameTimings ends={SCENE_TIMINGS} />
        <Exposure value={theme.exposure} />
        <color attach="background" args={[theme.background]} />
        <fog attach="fog" args={[theme.background, 90, 220]} />
        <SceneLights theme={theme} shadowMap={tier === "high" ? 2048 : 1024} />
        <FloorBase layout={doc.layout} theme={theme} />
        <ShaderGrid grid={grid} />
        <Paths doc={doc} theme={theme} />
        {floors.map((f) => (
          <group key={f.level ?? "ground"} position={[0, f.elevation, 0]}>
            <Machines
              doc={f.doc}
              theme={theme}
              released={released}
              selected={selected}
              hovered={hovered}
            />
          </group>
        ))}
        <PendingOutlines layout={doc.layout} ids={pendingIds} theme={theme} />
        <Entities doc={doc} theme={theme} />
        <WalkingUnits doc={doc} theme={theme} />
        <StorageDevices doc={doc} theme={theme} />
        <RailScene doc={doc} theme={theme} selection={selection} />
        <SpaceScene
          space={doc.space}
          layout={doc.layout}
          theme={theme}
          selection={selection}
          hovered={hovered}
        />
        <MovementScene movement={doc.movement} layout={doc.layout} theme={theme} />
        <AgentsLayer layout={doc.layout} theme={theme} />
        <FlowRibbons canvas="scene" doc={doc} theme={theme.appearance} />
        <LabelProjector
          doc={doc}
          rig={rig}
          selected={selected}
          hovered={hovered}
          popoverId={single ?? null}
          enabled={labels}
        />
        <CameraRig
          layout={doc.layout}
          footprints={doc.layout.footprints}
          movement={doc.movement}
          projection={projection}
          sync={split}
          onDrag={onDrag}
        />
        <GridFollowsCamera grid={grid} />
        <PostFx theme={theme} tier={tier} edges />
      </Canvas>
      <ObjectList canvas="scene" doc={doc} />
      <OverlayLayout
        canvas="scene"
        overlays={
          <>
            <SceneLabelLayer
              doc={doc}
              rig={rig}
              selected={selected}
              popoverId={single ?? null}
              duplicate={{ label: duplicate.label, run: () => runCommand(commands, duplicate.id) }}
              remove={{ label: remove.label, run: () => runCommand(commands, remove.id) }}
            />
            <HoverPill canvas="scene" doc={doc} />
            <SnapChip canvas="scene" />
            <ToolHint canvas="scene" />
            {!split && <PlaybackCard commands={commands} />}
            {!split && <AgentPlaybackCard theme={theme} />}
            <ShortcutHud canvas="scene" />
            {/* In split view the stage draws one legend and one dock for both panes. */}
            {!split && <ColourLegend canvas="scene" doc={doc} />}
            {!split && <SceneDock interactive={policy.chrome === "shown"} />}
            {doc.order.length === 0 && <EmptyView canvas="scene" />}
            <MeshCredits />
          </>
        }
      />
    </div>
  );
}

function Exposure({ value }: { value: number }) {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    gl.toneMappingExposure = value;
    invalidate();
  }, [gl, value, invalidate]);
  return null;
}

/** Centres the grid's distance fade on the orbit target. */
function GridFollowsCamera({ grid }: { grid: ReturnType<typeof useGridMaterial> }) {
  const controls = useThree((s) => s.controls) as unknown as {
    getTarget?(v: THREE.Vector3): THREE.Vector3;
    distance?: number;
    addEventListener?(t: string, f: () => void): void;
    removeEventListener?(t: string, f: () => void): void;
  } | null;
  useEffect(() => {
    if (!controls?.addEventListener || !controls.getTarget) return;
    const v = new THREE.Vector3();
    const update = () => {
      controls.getTarget?.(v);
      grid.setCenter(v.x, v.z, Math.max(60, (controls.distance ?? 40) * 3));
    };
    update();
    controls.addEventListener("update", update);
    return () => controls.removeEventListener?.("update", update);
  }, [controls, grid]);
  return null;
}
