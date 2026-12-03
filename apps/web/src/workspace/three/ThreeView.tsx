import { Canvas, type RootState, type ThreeEvent, useThree } from "@react-three/fiber";
import { DockSeparator, FloatingDock, SCENE_THEMES } from "@unbuilt/ui";
import { useCallback, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { XY } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useDoc, useModelStore } from "../../state/model-store.ts";
import { useRun } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { useViewLayout } from "../../state/view-layout.ts";
import { cameraCommands } from "../canvas/camera-bus.ts";
import { DockCommand } from "../canvas/DockCommand.tsx";
import { beginMove } from "../canvas/move-gesture.ts";
import {
  HoverPill,
  OverlayBand,
  ShortcutHud,
  SnapChip,
  usePolicy,
  useSnapKeys,
  visibilityClass,
} from "../canvas/overlays.tsx";
import { effectiveTier, useSpatial } from "../canvas/spatial-store.ts";
import { ColourByMenu, ColourLegend } from "../colour-by/ColourBy.tsx";
import { findCommand, useCommands } from "../commands.tsx";
import { runCommand } from "../dispatch.ts";
import { animateRevision, useAgentFx } from "./agent-fx.ts";
import { CameraRig } from "./CameraRig.tsx";
import { FlowRibbons } from "./FieldOverlays.tsx";
import { FrameDriver } from "./FrameDriver.tsx";
import { detectTier, pixelRatio } from "./frame-policy.ts";
import { worldToFloor } from "./framing.ts";
import { type MachinePointer, Machines } from "./Machines.tsx";
import { PostFx } from "./PostFx.tsx";
import { Entities, FloorBase, Paths, SceneLights } from "./Scene.tsx";
import { Callouts, ContextPopover } from "./SceneLabels.tsx";
import { ShaderGrid, useGridMaterial } from "./ShaderGrid.tsx";

const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const hit = new THREE.Vector3();

/** Floor point under a client position, through the scene camera; null above the horizon. */
function floorAt(state: RootState, clientX: number, clientY: number): XY | null {
  const rect = state.gl.domElement.getBoundingClientRect();
  ndc.set(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1,
  );
  ray.setFromCamera(ndc, state.camera);
  return ray.ray.intersectPlane(ground, hit) ? { x: hit.x, y: hit.z } : null;
}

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
  const followAgent = useSpatial((s) => s.followAgent);
  const hudOpen = useSpatial((s) => s.hudOpen);
  const split = useViewLayout((s) => s.split);
  const agentIds = useAgentFx((s) => s.ids);
  const running = useRun((s) => s.slow?.status === "running");
  const policy = usePolicy("scene");
  const commands = useCommands();
  const r3f = useRef<RootState | null>(null);
  const grid = useGridMaterial(theme, doc.layout);

  const hovered = interaction.kind === "hovering" ? interaction.id : null;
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

  const pointer: MachinePointer = useMemo(
    () => ({
      pickable: policy.pickable,
      hover: (id) => useSpatial.getState().dispatch("scene", { type: "hover", id }),
      press: (id, e: ThreeEvent<PointerEvent>) => {
        const state = r3f.current;
        if (!state) return;
        const layout = store.getState().history.present.layout;
        const toFloor = (cx: number, cy: number) => {
          const w = floorAt(state, cx, cy);
          return w ? worldToFloor(layout, w.x, w.y) : null;
        };
        const start = toFloor(e.nativeEvent.clientX, e.nativeEvent.clientY);
        if (!start) return;
        beginMove({
          canvas: "scene",
          store,
          id,
          client: { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY },
          floor: start,
          additive: e.shiftKey || e.metaKey || e.ctrlKey,
          toFloor,
        });
      },
    }),
    [policy.pickable, store],
  );

  const onGround = useMemo(
    () => ({
      move: (e: { point: THREE.Vector3 }) => {
        grid.setCursor(e.point.x, e.point.z);
        useSpatial.getState().dispatch("scene", { type: "hover", id: null });
        r3f.current?.invalidate();
      },
      click: (e: { delta: number }) => {
        if (e.delta < 4) useUi.getState().select([]);
      },
    }),
    [grid],
  );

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
    // biome-ignore lint/a11y/noStaticElementInteractions: clears hover when the pointer leaves the canvas; not an interactive control
    <div
      className="group/scene relative isolate h-full w-full overflow-hidden"
      data-handle="view:3d"
      data-labels={policy.labels}
      data-popover={policy.popover}
      style={{ cursor: policy.cursor === "default" ? undefined : policy.cursor }}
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
          animating={hovered !== null || agentIds.length > 0}
          tier={tier}
        />
        <Exposure value={theme.exposure} />
        <color attach="background" args={[theme.background]} />
        <fog attach="fog" args={[theme.background, 90, 220]} />
        <SceneLights theme={theme} shadowMap={tier === "high" ? 2048 : 1024} />
        <FloorBase layout={doc.layout} theme={theme} onGround={onGround} />
        <ShaderGrid grid={grid} />
        <Paths doc={doc} theme={theme} />
        <Machines
          doc={doc}
          theme={theme}
          released={released}
          selected={selected}
          hovered={hovered}
          pointer={pointer}
        />
        <Entities doc={doc} theme={theme} />
        <FlowRibbons canvas="scene" doc={doc} theme={theme.appearance} />
        {labels && <Callouts doc={doc} selected={selected} />}
        {single && (
          <ContextPopover
            doc={doc}
            id={single}
            duplicate={{ label: duplicate.label, run: () => runCommand(commands, duplicate.id) }}
            remove={{ label: remove.label, run: () => runCommand(commands, remove.id) }}
          />
        )}
        <CameraRig
          layout={doc.layout}
          footprints={doc.layout.footprints}
          projection={projection}
          sync={split}
          onDrag={onDrag}
        />
        <GridFollowsCamera grid={grid} />
        <PostFx theme={theme} tier={tier} edges />
      </Canvas>
      <OverlayBand>
        <HoverPill canvas="scene" doc={doc} />
        <SnapChip canvas="scene" />
        <ShortcutHud canvas="scene" />
        <ColourLegend canvas="scene" doc={doc} />
        <div
          className={`absolute bottom-3 left-1/2 -translate-x-1/2 transition-opacity duration-150 ${visibilityClass(policy.chromeInteractive ? "shown" : "faded")}`}
        >
          <FloatingDock label={t("spatial.dock")}>
            <DockCommand
              commands={commands}
              id="camera.projection"
              active={projection === "orthographic"}
            />
            <DockCommand commands={commands} id="camera.topView" />
            <DockCommand commands={commands} id="camera.orbitLeft" />
            <DockCommand commands={commands} id="camera.orbitRight" />
            <DockCommand commands={commands} id="camera.fitScene" />
            <DockCommand commands={commands} id="camera.frameSelection" />
            <DockSeparator />
            <ColourByMenu canvas="scene" />
            <DockCommand commands={commands} id="view.labels" active={labels} />
            <DockCommand commands={commands} id="view.quality" active={tier === "high"} />
            <DockCommand commands={commands} id="camera.followAgent" active={followAgent} />
            <DockSeparator />
            <DockCommand commands={commands} id="view.split" active={split} />
            <DockCommand commands={commands} id="view.shortcuts" active={hudOpen} />
          </FloatingDock>
        </div>
      </OverlayBand>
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
