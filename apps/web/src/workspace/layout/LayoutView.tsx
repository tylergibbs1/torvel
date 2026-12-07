import { OrthographicCamera } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import {
  BLOCK_STATES,
  DockSeparator,
  FloatingCard,
  FloatingDock,
  SCENE_THEMES,
  StateGlyph,
  StateLegend,
  useToast,
} from "@torvel/ui";
import {
  type DragEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type WheelEvent,
} from "react";
import { pathPoints, polylineLength, travelSeconds } from "../../data/geometry.ts";
import type { BlockKind, Footprint, ModelDocument, XY } from "../../data/types.ts";
import { fmt, formatDuration } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useDoc, useModelStore } from "../../state/model-store.ts";
import { useBlockLive, useRun } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { useViewLayout } from "../../state/view-layout.ts";
import { usePendingBlockIds } from "../agent/pending.ts";
import { GESTURE, SELECTION } from "../canvas/accent.ts";
import { useLiveStates } from "../canvas/accessible-names.ts";
import type { Guide } from "../canvas/align-guides.ts";
import { cameraCommands, navSync } from "../canvas/camera-bus.ts";
import { footprintClearances } from "../canvas/clearances.ts";
import { DockCommand } from "../canvas/DockCommand.tsx";
import { EmptyView } from "../canvas/EmptyView.tsx";
import { GuideLines } from "../canvas/GuideLines.tsx";
import { GESTURE_KEY_VARS } from "../canvas/gesture-keys.ts";
import { watchHeldKey } from "../canvas/held-key.ts";
import { beginMove } from "../canvas/move-gesture.ts";
import { ObjectList } from "../canvas/ObjectList.tsx";
import { Anchored, OverlayLayout } from "../canvas/OverlayLayout.tsx";
import { RULER_INSETS } from "../canvas/overlay-layout.ts";
import {
  GestureChip,
  HoverPill,
  ShortcutHud,
  SnapChip,
  ToolHint,
  usePolicy,
  useSnapKeys,
  visibilityClass,
} from "../canvas/overlays.tsx";
import { ADORNMENT } from "../canvas/screen-space.ts";
import { clampToFloor, snapPoint } from "../canvas/snapping.ts";
import { useSpatial } from "../canvas/spatial-store.ts";
import { wheelIntent } from "../canvas/wheel.ts";
import { ColourByMenu, ColourLegend } from "../colour-by/ColourBy.tsx";
import { useColourMode } from "../colour-by/live.ts";
import { useCommands, useEditing } from "../commands.tsx";
import { AgentPlaybackCard } from "../dynamics/AgentPlaybackCard.tsx";
import { AgentsLayer } from "../dynamics/AgentsLayer.tsx";
import { DRAG_MIME } from "../LeftRail.tsx";
import { MovementMarks } from "../movement/MovementMarks.tsx";
import { DrawHint, DrawMenu, PlaybackCard } from "../movement/MovementOverlays.tsx";
import { MovementScene } from "../movement/MovementScene.tsx";
import { useMovement, usePlaying } from "../movement/movement-store.ts";
import { useDrawing } from "../movement/useDrawing.ts";
import { RailScene } from "../rail/RailScene.tsx";
import { FrameDriver } from "../three/FrameDriver.tsx";
import { FrameTimings } from "../three/FrameTimings.tsx";
import {
  fitPlan,
  floorBounds,
  footprintAt,
  footprintBounds,
  footprintsIn,
  openingPlanView,
  type PlanView,
  planCenter,
  planFromCenter,
  sceneBounds,
  zoomPlanAt,
} from "../three/framing.ts";
import { Entities } from "../three/Scene.tsx";
import { useGridMaterial } from "../three/ShaderGrid.tsx";
import { ClearanceLines } from "./ClearanceLines.tsx";
import { FootprintHandles } from "./FootprintHandles.tsx";
import { type FloorLabelPlan, planFloorLabels } from "./floor-labels.ts";
import { LABEL_FONT } from "./labels.ts";
import { PlanCamera, PlanScene } from "./PlanScene.tsx";
import { rulerTicks } from "./rulers.ts";
import { onLevel, useShownLevel } from "./space/levels.ts";
import { SpaceMarks } from "./space/SpaceMarks.tsx";
import { LevelSwitcher, ScaleDialog, SpaceHint, SpaceMenu } from "./space/SpaceOverlays.tsx";
import { SpaceScene } from "./space/SpaceScene.tsx";
import { useSpace } from "./space/space-store.ts";
import { useSpaceDrawing } from "./space/useSpaceDrawing.ts";
import { beginTransform, type TransformGrip } from "./transform-gesture.ts";

/** Travel-time preview for every path-bound connection touching `id`. */
function boundTravel(doc: ModelDocument, id: string) {
  return doc.connections
    .filter((c) => c.path && (c.from === id || c.to === id))
    .map((c) => {
      const p = doc.layout.paths.find((x) => x.id === c.path);
      return {
        id: c.id,
        name: p?.name ?? "path",
        length: p ? polylineLength(pathPoints(doc.layout, p)) : 0,
        seconds: travelSeconds(doc.layout, c),
      };
    });
}

/** A footprint being resized or rotated, before release commits it. */
type LiveFootprint = { readonly id: string; readonly fp: Footprint };

/** The document with live drag positions applied (draw-only; never committed from here). */
function withOverrides(
  doc: ModelDocument,
  overrides: Readonly<Record<string, XY>>,
  live: LiveFootprint | null,
): ModelDocument {
  const ids = Object.keys(overrides);
  if (ids.length === 0 && !live) return doc;
  const footprints = { ...doc.layout.footprints };
  if (live) footprints[live.id] = live.fp;
  for (const id of ids) {
    const fp = footprints[id];
    const at = overrides[id];
    if (fp && at) footprints[id] = { ...fp, x: at.x, y: at.y };
  }
  return { ...doc, layout: { ...doc.layout, footprints } };
}

type Pan = { x: number; y: number; view: PlanView };

const LAYOUT_TIMINGS = ["projectOpen"] as const;

/**
 * The Layout view: the top-down plan of the same scene as 3D. An orthographic WebGL layer
 * draws the floor, the shared shader grid, paths, footprints and entities; an SVG layer on top
 * names things, marks the selection and takes the pointer. Left-drag moves equipment or draws
 * a selection box, right/middle-drag (or Space+drag) and two fingers pan, a pinch or
 * ⌘/Ctrl + wheel zooms (canvas/wheel.ts).
 */
export function LayoutView() {
  const whole = useDoc();
  const level = useShownLevel();
  // Layout shows one level at a time: what stands on the others is out of reach.
  const committed = useMemo(() => onLevel(whole, level), [whole, level]);
  const store = useModelStore();
  const overrides = useSpatial((s) => s.overrides);
  const [live, setLive] = useState<LiveFootprint | null>(null);
  const [guides, setGuides] = useState<readonly Guide[]>([]);
  const doc = useMemo(
    () => withOverrides(committed, overrides, live),
    [committed, overrides, live],
  );
  const themeName = useUi((s) => s.theme);
  const theme = SCENE_THEMES[themeName];
  const selection = useUi((s) => s.selection);
  const interaction = useSpatial((s) => s.interaction.plan);
  const labelsOn = useSpatial((s) => s.labels);
  const hudOpen = useSpatial((s) => s.hudOpen);
  const split = useViewLayout((s) => s.split);
  const running = useRun((s) => s.slow?.status === "running");
  const policy = usePolicy("plan");
  const liveStates = useLiveStates();
  const pendingIds = usePendingBlockIds();
  const colourMode = useColourMode("plan");
  const snapBypass = useSpatial((s) => s.snapBypass);
  const commands = useCommands();
  const toast = useToast();
  const grid = useGridMaterial(theme, doc.layout);
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<PlanView | null>(null);
  const [azimuth, setAzimuth] = useState<number | null>(null);
  const [ghost, setGhost] = useState<XY | null>(null);
  const pan = useRef<Pan | null>(null);
  /** Space held: a left drag pans. State, not a ref, so the cursor follows it. */
  const [spaceHeld, setSpaceHeld] = useState(false);
  const moveBefore = useRef<{ id: string; before: ReturnType<typeof boundTravel> } | null>(null);
  const layout = doc.layout;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const splitRef = useRef(split);
  splitRef.current = split;
  const viewRef = useRef(view);
  viewRef.current = view;

  useSnapKeys(
    interaction.kind === "moving" ||
      interaction.kind === "placing" ||
      (interaction.kind === "transforming" && interaction.mode === "resize"),
  );

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setSize({ w: width, h: height });
      setView((v) =>
        v || width === 0 ? v : openingPlanView(committed.layout, { w: width, h: height }),
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [committed.layout]);

  // A pinch arrives as a ctrl+wheel: keep the browser from zooming the page (React's onWheel
  // is passive and cannot).
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const stop = (e: globalThis.WheelEvent) => e.preventDefault();
    el.addEventListener("wheel", stop, { passive: false });
    return () => el.removeEventListener("wheel", stop);
  }, []);

  const azimuthRef = useRef(azimuth);
  azimuthRef.current = azimuth;
  /** User navigation: update the view and, in split view, tell the 3D scene. */
  const navigate = useCallback((next: PlanView) => {
    setView(next);
    if (!splitRef.current) return;
    const c = planCenter(next, sizeRef.current);
    navSync.emit({
      from: "plan",
      target: c.target,
      viewWidth: c.viewWidth,
      azimuth: azimuthRef.current ?? 0,
    });
  }, []);

  // Split view opens with the plan framed to the floor (the 3D camera may look anywhere after an
  // orbit); the scene follows the plan, keeping its own angle.
  const hasView = view !== null;
  useEffect(() => {
    const v = viewRef.current;
    if (split && hasView && v !== null) navigate(v);
  }, [split, hasView, navigate]);

  // The scene's navigation and camera commands.
  useEffect(
    () =>
      navSync.on((v) => {
        if (v.from !== "scene" || !splitRef.current) return;
        setAzimuth(v.azimuth);
        setView(planFromCenter(v.target, v.viewWidth, sizeRef.current));
      }),
    [],
  );
  useEffect(() => {
    if (!split) setAzimuth(null);
  }, [split]);
  useEffect(
    () =>
      cameraCommands.on((cmd) => {
        const s = { w: sizeRef.current.w, h: sizeRef.current.h };
        const l = store.getState().history.present.layout;
        if (cmd.type === "fit-scene")
          navigate(
            fitPlan(
              sceneBounds(l.footprints, store.getState().history.present.movement) ??
                floorBounds(l),
              s,
            ),
          );
        else if (cmd.type === "frame-selection" || cmd.type === "frame-ids") {
          const b = footprintBounds(l.footprints, cmd.ids);
          if (b) navigate(fitPlan(b, s, 120));
        } else if (cmd.type === "zoom" && viewRef.current && useUi.getState().tab !== "process")
          navigate(
            zoomPlanAt(viewRef.current, cmd.direction > 0 ? 1.25 : 1 / 1.25, s.w / 2, s.h / 2),
          );
      }),
    [store, navigate],
  );

  // Space + left drag pans; released on blur, so a lost keyup cannot leave the plan panning.
  useEffect(() => watchHeldKey("Space", setSpaceHeld), []);

  const v = view ?? { s: 20, tx: 0, ty: 0 };
  const drawing = useDrawing(store, v.s);
  const spaceDrawing = useSpaceDrawing(store, v.s);
  const spaceTool = useSpace((s) => s.tool);
  const playing = usePlaying();
  const tool = useMovement((s) => s.tool);
  // Read-only: no resize or rotate grips; the properties panel says why.
  const editable = useEditing().ok;
  const sx = (x: number) => v.tx + x * v.s;
  const sy = (y: number) => v.ty + y * v.s;
  const local = (clientX: number, clientY: number) => {
    const r = host.current?.getBoundingClientRect();
    return r ? { x: clientX - r.left, y: clientY - r.top } : { x: 0, y: 0 };
  };
  const toFloor = (clientX: number, clientY: number): XY => {
    const p = local(clientX, clientY);
    return { x: (p.x - v.tx) / v.s, y: (p.y - v.ty) / v.s };
  };
  const dispatch = useSpatial.getState().dispatch;

  function onWheel(e: WheelEvent) {
    const intent = wheelIntent(e);
    if (intent.kind === "pan") {
      navigate({ ...v, tx: v.tx + intent.dx, ty: v.ty + intent.dy });
      return;
    }
    const p = local(e.clientX, e.clientY);
    navigate(zoomPlanAt(v, intent.factor, p.x, p.y));
  }

  function onPointerDown(e: PointerEvent<SVGSVGElement>) {
    const at = toFloor(e.clientX, e.clientY);
    if (e.button === 1 || e.button === 2 || (e.button === 0 && spaceHeld)) {
      e.currentTarget.setPointerCapture(e.pointerId);
      pan.current = { x: e.clientX, y: e.clientY, view: v };
      dispatch("plan", { type: "camera-start" });
      return;
    }
    if (e.button !== 0) return;
    if (drawing.down(at, e.altKey) || spaceDrawing.down(at, e.altKey)) {
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    const id = footprintAt(committed.layout.footprints, committed.order, at);
    if (id) {
      moveBefore.current = { id, before: boundTravel(committed, id) };
      beginMove({
        canvas: "plan",
        store,
        id,
        client: { x: e.clientX, y: e.clientY },
        floor: at,
        additive: e.shiftKey || e.metaKey || e.ctrlKey,
        toFloor,
        pxPerMetre: () => viewRef.current?.s ?? v.s,
        onGuides: setGuides,
        onEnd: travelToast,
      });
      return;
    }
    if (drawing.select(at, e.shiftKey || e.metaKey || e.ctrlKey)) return;
    if (spaceDrawing.select(at, e.shiftKey || e.metaKey || e.ctrlKey)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (!e.shiftKey) useUi.getState().select([]);
    dispatch("plan", { type: "press-empty", at });
  }

  function onPointerMove(e: PointerEvent<SVGSVGElement>) {
    const p = pan.current;
    if (p) {
      navigate({ ...p.view, tx: p.view.tx + e.clientX - p.x, ty: p.view.ty + e.clientY - p.y });
      return;
    }
    const at = toFloor(e.clientX, e.clientY);
    grid.setCursor(at.x - layout.width / 2, at.y - layout.depth / 2);
    if (drawing.move(at, e.altKey) || spaceDrawing.move(at, e.altKey)) return;
    const s = useSpatial.getState().interaction.plan;
    if (s.kind === "box-select") dispatch("plan", { type: "drag", at, ids: [] });
    else if (s.kind === "idle" || s.kind === "hovering")
      dispatch("plan", {
        type: "hover",
        id: footprintAt(committed.layout.footprints, committed.order, at),
      });
  }

  function onPointerUp() {
    if (pan.current) {
      pan.current = null;
      dispatch("plan", { type: "camera-end" });
      return;
    }
    if (drawing.up() || spaceDrawing.up()) return;
    const s = useSpatial.getState().interaction.plan;
    if (s.kind === "box-select") {
      const ids = footprintsIn(committed.layout.footprints, committed.order, s.from, s.to);
      if (Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y) * v.s > 3) {
        const ui = useUi.getState();
        ui.select([...new Set([...ui.selection, ...ids])]);
      }
      dispatch("plan", { type: "release" });
    }
  }

  function startTransform(id: string, grip: TransformGrip, e: PointerEvent<SVGElement>) {
    if (e.button !== 0) return;
    e.stopPropagation();
    beginTransform({
      store,
      id,
      grip,
      floor: toFloor(e.clientX, e.clientY),
      toFloor,
      onLive: (fp) => setLive(fp ? { id, fp } : null),
    });
  }

  function travelToast() {
    const m = moveBefore.current;
    moveBefore.current = null;
    if (!m) return;
    const after = boundTravel(store.getState().history.present, m.id);
    const changed = after.find(
      (a) =>
        Math.abs(a.seconds - (m.before.find((b) => b.id === a.id)?.seconds ?? a.seconds)) > 0.05,
    );
    if (!changed) return;
    const b = m.before.find((x) => x.id === changed.id);
    toast({
      title: t("layout.travelChanged", { name: changed.name }),
      description: t("layout.travelChangedDetail", {
        before: formatDuration(b?.seconds ?? 0),
        after: formatDuration(changed.seconds),
      }),
    });
  }

  // Palette drops place new equipment where they land.
  const placeAt = (e: DragEvent): XY => {
    const s = useSpatial.getState();
    const raw = toFloor(e.clientX, e.clientY);
    return clampToFloor(
      snapPoint({ at: raw, step: s.snap, bypass: e.altKey }).at,
      { w: 2, d: 2, rotation: 0 },
      layout,
    );
  };
  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (useSpatial.getState().interaction.plan.kind !== "placing")
      dispatch("plan", { type: "place-start", block: "processor" });
    setGhost(placeAt(e));
  };
  const endPlace = () => {
    setGhost(null);
    dispatch("plan", { type: "place-end" });
  };
  const onDrop = (e: DragEvent) => {
    const kind = e.dataTransfer.getData(DRAG_MIME) as BlockKind;
    const at = placeAt(e);
    endPlace();
    if (!kind || !editable) return;
    e.preventDefault();
    useUi.getState().select([store.getState().placeBlock(kind, at, level ?? undefined)]);
  };

  const selected = new Set(selection);
  const moving = interaction.kind === "moving" ? interaction.ids : [];
  const movingNow =
    moveBefore.current && moving.length > 0 ? boundTravel(doc, moveBefore.current.id) : [];
  const scaleBar = [1, 2, 5, 10, 20].find((m) => m * v.s >= 60) ?? 20;
  // Every state glyph on the floor gets a key, unless the colour legend already is one.
  const statesShown = BLOCK_STATES.filter((st) =>
    doc.order.some((id) => layout.footprints[id] && liveStates.get(id) === st),
  );
  const box = interaction.kind === "box-select" ? interaction : null;
  // Handles for one selected footprint; they step back while another drag owns the pointer.
  const handlesFor =
    selection.length === 1 && selection[0] && layout.footprints[selection[0]] ? selection[0] : null;
  const handledFp = handlesFor ? layout.footprints[handlesFor] : undefined;
  // Clearances for what is being moved or reshaped, else for one resting selection.
  const clearanceIds =
    interaction.kind === "moving"
      ? interaction.ids
      : interaction.kind === "transforming"
        ? [interaction.id]
        : (interaction.kind === "idle" || interaction.kind === "hovering") && handlesFor
          ? [handlesFor]
          : [];
  const handlesVisibility =
    interaction.kind === "transforming"
      ? "shown"
      : interaction.kind === "moving"
        ? "hidden"
        : policy.otherHandles;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: palette drop target; the palette's own click-to-add is the keyboard path
    <div
      ref={host}
      className="group/plan relative isolate h-full w-full overflow-hidden bg-bg select-none"
      data-handle="view:layout"
      onDragOver={onDragOver}
      onDragLeave={endPlace}
      onDrop={onDrop}
    >
      <div className="pointer-events-none absolute inset-0">
        <Canvas frameloop="never" dpr={[1, 2]} flat gl={{ antialias: true, stencil: false }}>
          <FrameDriver running={running} animating={playing} tier="high" />
          <FrameTimings ends={LAYOUT_TIMINGS} />
          <color attach="background" args={[theme.background]} />
          <OrthographicCamera makeDefault position={[0, 80, 0]} />
          <PlanCamera view={v} size={size} layout={layout} grid={grid} />
          <PlanScene doc={doc} theme={theme} grid={grid} />
          <Entities doc={doc} theme={theme} flat />
          <SpaceScene
            space={doc.space}
            layout={layout}
            theme={theme}
            flat
            shown={level}
            selection={selection}
          />
          <RailScene doc={doc} theme={theme} flat selection={selection} />
          <MovementScene movement={doc.movement} layout={layout} theme={theme} flat />
          <AgentsLayer layout={layout} theme={theme} flat />
        </Canvas>
      </div>
      {view && size.w > 0 && (
        <svg
          role="application"
          aria-label={t("layout.label")}
          data-handle="layout:floor"
          width={size.w}
          height={size.h}
          onWheel={onWheel}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={() => drawing.doubleClick() || spaceDrawing.doubleClick()}
          onPointerLeave={() => dispatch("plan", { type: "hover", id: null })}
          onContextMenu={(e) => e.preventDefault()}
          className="absolute inset-0 block touch-none"
          style={{ cursor: spaceHeld ? "grab" : tool || spaceTool ? "crosshair" : policy.cursor }}
        >
          <SpaceMarks space={doc.space} v={v} labels={labelsOn} selection={selection} />
          <MovementMarks movement={doc.movement} v={v} selection={selection} labels={labelsOn} />
          {doc.order.map((id) => {
            const fp = layout.footprints[id];
            if (!fp) return null;
            const b = footprintBounds(layout.footprints, [id]);
            if (!b) return null;
            const isSel = selected.has(id);
            const isHover = interaction.kind === "hovering" && interaction.id === id;
            // A single selection gets the handles (and their outline) instead of the plain ring.
            const handled = isSel && handlesFor === id;
            return (
              <g key={id} data-object={id}>
                {(isSel || isHover) && !handled && (
                  <rect
                    x={sx(b.minX) - ADORNMENT.outlinePad}
                    y={sy(b.minY) - ADORNMENT.outlinePad}
                    width={(b.maxX - b.minX) * v.s + 2 * ADORNMENT.outlinePad}
                    height={(b.maxY - b.minY) * v.s + 2 * ADORNMENT.outlinePad}
                    rx={3}
                    fill="none"
                    stroke={isSel ? SELECTION.stroke : theme.outline.hover}
                    strokeOpacity={isSel ? 1 : 0.8}
                    strokeWidth={isSel ? 1.5 : 1}
                  />
                )}
                {pendingIds.has(id) && (
                  // UI-ARCHITECTURE §10.3: dashed amber, outside the selection ring.
                  <rect
                    data-agent-pending
                    x={sx(b.minX) - ADORNMENT.outlinePad - 2}
                    y={sy(b.minY) - ADORNMENT.outlinePad - 2}
                    width={(b.maxX - b.minX) * v.s + 2 * (ADORNMENT.outlinePad + 2)}
                    height={(b.maxY - b.minY) * v.s + 2 * (ADORNMENT.outlinePad + 2)}
                    rx={4}
                    fill="none"
                    stroke="var(--warning)"
                    strokeDasharray="4 3"
                  />
                )}
                <FootprintStatus id={id} x={sx(b.maxX) - 7} y={sy(b.minY) + 7} />
              </g>
            );
          })}
          <g className={`transition-opacity duration-150 ${visibilityClass(policy.labels)}`}>
            <FloorLabels
              plan={planFloorLabels({
                doc,
                v,
                size,
                selected,
                hovered: interaction.kind === "hovering" ? interaction.id : null,
                labelsOn,
                handled: handledFp ?? null,
              })}
              selected={selected}
            />
          </g>
          {handledFp && handlesFor && editable && (
            <g className={`transition-opacity duration-150 ${visibilityClass(handlesVisibility)}`}>
              <FootprintHandles
                fp={handledFp}
                v={v}
                onResize={(h, e) => startTransform(handlesFor, { kind: "resize", handle: h }, e)}
                onRotate={(e) => startTransform(handlesFor, { kind: "rotate" }, e)}
              />
            </g>
          )}
          {guides.length > 0 && (
            <GuideLines guides={guides} toScreen={(p) => ({ x: sx(p.x), y: sy(p.y) })} />
          )}
          {clearanceIds.length > 0 && (
            <ClearanceLines
              items={footprintClearances(layout, clearanceIds)}
              live={interaction.kind === "moving" || interaction.kind === "transforming"}
              toScreen={(p) => ({ x: sx(p.x), y: sy(p.y) })}
            />
          )}
          {azimuth !== null && <ViewCone size={size} azimuth={azimuth} />}
          {ghost && (
            <rect
              x={sx(ghost.x - 1)}
              y={sy(ghost.y - 1)}
              width={2 * v.s}
              height={2 * v.s}
              rx={3}
              fill={GESTURE.fill}
              stroke={GESTURE.stroke}
              strokeDasharray="4 3"
            />
          )}
          {box && (
            <rect
              x={Math.min(sx(box.from.x), sx(box.to.x))}
              y={Math.min(sy(box.from.y), sy(box.to.y))}
              width={Math.abs(box.to.x - box.from.x) * v.s}
              height={Math.abs(box.to.y - box.from.y) * v.s}
              fill={GESTURE.fill}
              stroke={GESTURE.stroke}
            />
          )}
          <Rulers v={v} size={size} layout={layout} />
        </svg>
      )}

      <ObjectList canvas="plan" doc={doc} />
      <OverlayLayout
        canvas="plan"
        insets={RULER_INSETS}
        overlays={
          <>
            <HoverPill canvas="plan" doc={doc} />
            <SnapChip canvas="plan" />
            {interaction.kind === "transforming" && interaction.mode === "rotate" && live && (
              <GestureChip
                canvas="plan"
                free={snapBypass}
                value={t("layout.angle", { n: fmt(live.fp.rotation, 0) })}
                hint={t("spatial.rotateHint", GESTURE_KEY_VARS)}
              />
            )}
            <ToolHint canvas="plan" />
            <DrawHint />
            <SpaceHint />
            <LevelSwitcher commands={commands} />
            <ScaleDialog />
            <PlaybackCard commands={commands} />
            <AgentPlaybackCard theme={theme} />
            <ShortcutHud canvas="plan" />
            {!split && (
              <div className={`transition-opacity duration-150 ${visibilityClass(policy.chrome)}`}>
                <ColourLegend canvas="plan" doc={doc} />
              </div>
            )}
            {statesShown.length > 0 && colourMode !== "state" && (
              <Anchored id="state-legend">
                <FloatingCard
                  className="flex w-52 flex-col gap-1.5 px-3 py-2"
                  role="group"
                  aria-label={t("colour.legend")}
                  data-handle="plan:state-legend"
                >
                  <span className="text-12 font-medium">{t("colour.mode.state")}</span>
                  <StateLegend states={statesShown} label={(st) => t(`state.${st}`)} />
                </FloatingCard>
              </Anchored>
            )}
            <Anchored
              id="scale-bar"
              role="img"
              aria-label={t("layout.scaleBar", { count: scaleBar })}
            >
              <span className="flex flex-col items-start gap-0.5">
                <span className="font-mono text-11 text-faint">
                  {t("layout.metres", { n: scaleBar })}
                </span>
                <span
                  className="block h-1 border-x border-b border-line-strong"
                  style={{ width: scaleBar * v.s }}
                />
              </span>
            </Anchored>
            {/* In split view the stage draws one dock for both panes; the plan follows its camera. */}
            {!split && (
              <Anchored
                id="dock"
                className={`transition-opacity duration-150 ${visibilityClass(policy.chrome)}`}
              >
                <FloatingDock label={t("spatial.dock")}>
                  <DockCommand commands={commands} id="view.zoomOut" />
                  <DockCommand commands={commands} id="view.zoomIn" />
                  <DockCommand commands={commands} id="camera.fitScene" />
                  <DockCommand commands={commands} id="camera.frameSelection" />
                  <DockSeparator />
                  <DrawMenu commands={commands} />
                  <SpaceMenu commands={commands} />
                  <DockCommand commands={commands} id="movement.run" />
                  <DockSeparator />
                  <ColourByMenu canvas="plan" />
                  <DockCommand commands={commands} id="view.labels" active={labelsOn} />
                  <DockCommand commands={commands} id="view.split" active={split} />
                  <DockCommand commands={commands} id="view.shortcuts" active={hudOpen} />
                </FloatingDock>
              </Anchored>
            )}
            {movingNow.length > 0 && moveBefore.current && (
              <Anchored id="travel">
                <TravelCard moving={movingNow} before={moveBefore.current.before} />
              </Anchored>
            )}
            {doc.order.length === 0 && <EmptyView canvas="plan" />}
          </>
        }
      />
    </div>
  );
}

/** Where the 3D camera stands and looks, drawn as a cone on the plan in split view. */
function ViewCone({ size, azimuth }: { size: { w: number; h: number }; azimuth: number }) {
  const cx = size.w / 2;
  const cy = size.h / 2;
  // camera-controls azimuth: the camera sits at +sin(a) x, +cos(a) z from the target.
  const dx = Math.sin(azimuth);
  const dy = Math.cos(azimuth);
  const r = 34;
  const spread = 0.42;
  const ex = cx + dx * r;
  const ey = cy + dy * r;
  const rot = (a: number) => ({
    x: cx + (dx * Math.cos(a) - dy * Math.sin(a)) * r * 1.6,
    y: cy + (dx * Math.sin(a) + dy * Math.cos(a)) * r * 1.6,
  });
  const l = rot(spread);
  const rr = rot(-spread);
  return (
    <g className="pointer-events-none">
      <title>{t("spatial.viewCone")}</title>
      <path
        d={`M ${ex} ${ey} L ${cx} ${cy} M ${l.x} ${l.y} L ${cx} ${cy} L ${rr.x} ${rr.y}`}
        stroke="var(--text-muted)"
        strokeWidth={1.5}
        fill="none"
        opacity={0.8}
      />
      <circle cx={ex} cy={ey} r={4} fill="var(--text-muted)" />
      <circle cx={cx} cy={cy} r={2.5} fill="var(--text)" />
    </g>
  );
}

/** Edge rulers with metre labels every 5 m, pinned to the viewport. */
function Rulers({
  v,
  size,
  layout,
}: {
  v: PlanView;
  size: { w: number; h: number };
  layout: ModelDocument["layout"];
}) {
  const xs = rulerTicks(layout.width, v.s);
  const ys = rulerTicks(layout.depth, v.s);
  return (
    <g className="pointer-events-none font-mono" fontSize={LABEL_FONT} fill="var(--text-faint)">
      <rect x={0} y={0} width={size.w} height={18} fill="var(--bg)" opacity={0.85} />
      <rect x={0} y={0} width={28} height={size.h} fill="var(--bg)" opacity={0.85} />
      {xs.map((x) => (
        <text key={`x${x}`} x={v.tx + x * v.s} y={13} textAnchor="middle">
          {x}
        </text>
      ))}
      {ys.map((y) => (
        <text key={`y${y}`} x={22} y={v.ty + y * v.s + 4} textAnchor="end">
          {y}
        </text>
      ))}
      <text x={6} y={13}>
        m
      </text>
    </g>
  );
}

/** Every name on the floor in one layer (see `planFloorLabels`). */
function FloorLabels({ plan, selected }: { plan: FloorLabelPlan; selected: ReadonlySet<string> }) {
  const halo = {
    stroke: "var(--bg)",
    strokeWidth: 3,
    strokeLinejoin: "round" as const,
    paintOrder: "stroke",
  };
  return (
    <g className="pointer-events-none" data-handle="layout:labels">
      {plan.areas.map((a) => (
        <text
          key={a.id}
          x={a.box.x}
          y={a.box.y + 11}
          fontSize={LABEL_FONT}
          fill="var(--text-muted)"
          {...halo}
        >
          {a.text}
        </text>
      ))}
      {plan.labels.map((l) => {
        const isPath = l.id.startsWith("path:");
        return (
          <g key={l.id} data-handle={`layout:label:${l.id}`}>
            {l.leader && (
              <line
                x1={l.leader.x1}
                y1={l.leader.y1}
                x2={l.leader.x2}
                y2={l.leader.y2}
                stroke="var(--line-strong)"
              />
            )}
            <text
              x={l.box.x + l.box.w / 2}
              y={l.box.y + 11}
              textAnchor="middle"
              fontSize={LABEL_FONT}
              fontWeight={isPath ? 400 : 500}
              fill={
                selected.has(l.id) ? SELECTION.ink : isPath ? "var(--text-muted)" : "var(--text)"
              }
              className={isPath ? "font-mono" : undefined}
              {...halo}
            >
              {l.text}
            </text>
          </g>
        );
      })}
    </g>
  );
}

/** A footprint's live state glyph (shape and colour); the only part of the plan that re-renders during a run. */
function FootprintStatus({ id, x, y }: { id: string; x: number; y: number }) {
  const state = useBlockLive(id, (b) => b.state);
  return state ? <StateGlyph state={state} cx={x} cy={y} label={t(`state.${state}`)} /> : null;
}

/** Path length and travel time before → after while a path-bound block moves. */
function TravelCard({
  moving,
  before,
}: {
  moving: ReturnType<typeof boundTravel>;
  before: ReturnType<typeof boundTravel>;
}) {
  return (
    <FloatingCard className="flex flex-col gap-0.5 px-3 py-2" role="status">
      {moving.map((m) => {
        const b = before.find((x) => x.id === m.id);
        return (
          <span key={m.id} className="font-mono text-11 whitespace-nowrap tnum">
            <span className="text-muted-foreground">{m.name}</span>{" "}
            <span className="text-faint">{fmt(b?.length ?? 0, 1)} →</span>{" "}
            <span className="text-foreground">{t("layout.metres", { n: fmt(m.length, 1) })}</span>
            <span className="text-faint">{t("layout.travel")}</span>
            <span className="text-faint">{formatDuration(b?.seconds ?? 0)} →</span>{" "}
            <span className="text-foreground">{formatDuration(m.seconds)}</span>
          </span>
        );
      })}
      <span className="text-11 text-faint">{t("layout.movingNote")}</span>
    </FloatingCard>
  );
}
