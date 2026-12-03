import { OrthographicCamera } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import {
  BLOCK_STATES,
  DockButton,
  DockSeparator,
  FloatingCard,
  FloatingDock,
  SCENE_THEMES,
  STATE_TOKEN,
  useToast,
} from "@unbuilt/ui";
import { Minus, Plus } from "lucide-react";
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
import { pathPoints, pointAlong, polylineLength, travelSeconds } from "../../data/geometry.ts";
import type { BlockKind, BlockState, ModelDocument, XY } from "../../data/types.ts";
import { fmt, formatDuration } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useDoc, useModelStore } from "../../state/model-store.ts";
import { useBlockLive, useRun } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { useViewLayout } from "../../state/view-layout.ts";
import { cameraCommands, lastSyncedView, navSync } from "../canvas/camera-bus.ts";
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
import { clampToFloor, snapPoint } from "../canvas/snapping.ts";
import { useSpatial } from "../canvas/spatial-store.ts";
import { ColourByMenu, ColourLegend } from "../colour-by/ColourBy.tsx";
import { useCommands } from "../commands.tsx";
import { DRAG_MIME } from "../LeftRail.tsx";
import { FrameDriver } from "../three/FrameDriver.tsx";
import {
  fitPlan,
  floorBounds,
  footprintAt,
  footprintBounds,
  footprintsIn,
  type PlanView,
  planCenter,
  planFromCenter,
  zoomPlanAt,
} from "../three/framing.ts";
import { Entities } from "../three/Scene.tsx";
import { useGridMaterial } from "../three/ShaderGrid.tsx";
import {
  type Box,
  estimateWidth,
  LABEL_FONT,
  type LabelRequest,
  type Obstacle,
  placeLabels,
} from "./labels.ts";
import { PlanCamera, PlanScene } from "./PlanScene.tsx";

const STATE_VAR = Object.fromEntries(
  BLOCK_STATES.map((s) => [s, `var(--${STATE_TOKEN[s]})`]),
) as Record<BlockState, string>;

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

/** The document with live drag positions applied (draw-only; never committed from here). */
function withOverrides(doc: ModelDocument, overrides: Readonly<Record<string, XY>>): ModelDocument {
  const ids = Object.keys(overrides);
  if (ids.length === 0) return doc;
  const footprints = { ...doc.layout.footprints };
  for (const id of ids) {
    const fp = footprints[id];
    const at = overrides[id];
    if (fp && at) footprints[id] = { ...fp, x: at.x, y: at.y };
  }
  return { ...doc, layout: { ...doc.layout, footprints } };
}

type Pan = { x: number; y: number; view: PlanView };

/**
 * The Layout view: the top-down plan of the same scene as 3D. An orthographic WebGL layer
 * draws the floor, the shared shader grid, paths, footprints and entities; an SVG layer on top
 * names things, marks the selection and takes the pointer. Left-drag moves equipment or draws
 * a selection box, right/middle-drag (or Space+drag) pans, the wheel zooms.
 */
export function LayoutView() {
  const committed = useDoc();
  const store = useModelStore();
  const overrides = useSpatial((s) => s.overrides);
  const doc = useMemo(() => withOverrides(committed, overrides), [committed, overrides]);
  const themeName = useUi((s) => s.theme);
  const theme = SCENE_THEMES[themeName];
  const selection = useUi((s) => s.selection);
  const interaction = useSpatial((s) => s.interaction.plan);
  const labelsOn = useSpatial((s) => s.labels);
  const hudOpen = useSpatial((s) => s.hudOpen);
  const split = useViewLayout((s) => s.split);
  const running = useRun((s) => s.slow?.status === "running");
  const policy = usePolicy("plan");
  const commands = useCommands();
  const toast = useToast();
  const grid = useGridMaterial(theme, doc.layout);
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<PlanView | null>(null);
  const [azimuth, setAzimuth] = useState<number | null>(null);
  const [ghost, setGhost] = useState<XY | null>(null);
  const pan = useRef<Pan | null>(null);
  const space = useRef(false);
  const moveBefore = useRef<{ id: string; before: ReturnType<typeof boundTravel> } | null>(null);
  const layout = doc.layout;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const splitRef = useRef(split);
  splitRef.current = split;

  useSnapKeys(interaction.kind === "moving" || interaction.kind === "placing");

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setSize({ w: width, h: height });
      setView((v) => {
        if (v || width === 0) return v;
        const synced = splitRef.current ? lastSyncedView() : null;
        return synced
          ? planFromCenter(synced.target, synced.viewWidth, { w: width, h: height })
          : fitPlan(floorBounds(committed.layout), { w: width, h: height });
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [committed.layout]);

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
          navigate(fitPlan(footprintBounds(l.footprints) ?? floorBounds(l), s));
        else if (cmd.type === "frame-selection" || cmd.type === "frame-ids") {
          const b = footprintBounds(l.footprints, cmd.ids);
          if (b) navigate(fitPlan(b, s, 120));
        }
      }),
    [store, navigate],
  );

  // Space + left drag pans.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space") space.current = true;
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") space.current = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  const v = view ?? { s: 20, tx: 0, ty: 0 };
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
    const p = local(e.clientX, e.clientY);
    navigate(zoomPlanAt(v, Math.exp(-e.deltaY * 0.0015), p.x, p.y));
  }

  function onPointerDown(e: PointerEvent<SVGSVGElement>) {
    const at = toFloor(e.clientX, e.clientY);
    if (e.button === 1 || e.button === 2 || (e.button === 0 && space.current)) {
      e.currentTarget.setPointerCapture(e.pointerId);
      pan.current = { x: e.clientX, y: e.clientY, view: v };
      dispatch("plan", { type: "camera-start" });
      return;
    }
    if (e.button !== 0) return;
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
        onEnd: travelToast,
      });
      return;
    }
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
    if (!kind) return;
    e.preventDefault();
    useUi.getState().select([store.getState().placeBlock(kind, at)]);
  };

  const selected = new Set(selection);
  const moving = interaction.kind === "moving" ? interaction.ids : [];
  const movingNow =
    moveBefore.current && moving.length > 0 ? boundTravel(doc, moveBefore.current.id) : [];
  const scaleBar = [1, 2, 5, 10, 20].find((m) => m * v.s >= 60) ?? 20;
  const box = interaction.kind === "box-select" ? interaction : null;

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
          <FrameDriver running={running} animating={false} tier="high" />
          <color attach="background" args={[theme.background]} />
          <OrthographicCamera makeDefault position={[0, 80, 0]} />
          <PlanCamera view={v} size={size} layout={layout} grid={grid} />
          <PlanScene doc={doc} theme={theme} grid={grid} />
          <Entities doc={doc} theme={theme} flat />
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
          onPointerLeave={() => dispatch("plan", { type: "hover", id: null })}
          onContextMenu={(e) => e.preventDefault()}
          className="absolute inset-0 block touch-none"
          style={{ cursor: space.current ? "grab" : policy.cursor }}
        >
          {doc.order.map((id) => {
            const fp = layout.footprints[id];
            if (!fp) return null;
            const b = footprintBounds(layout.footprints, [id]);
            if (!b) return null;
            const isSel = selected.has(id);
            const isHover = interaction.kind === "hovering" && interaction.id === id;
            return (
              <g key={id} data-object={id}>
                {(isSel || isHover) && (
                  <rect
                    x={sx(b.minX) - 2}
                    y={sy(b.minY) - 2}
                    width={(b.maxX - b.minX) * v.s + 4}
                    height={(b.maxY - b.minY) * v.s + 4}
                    rx={3}
                    fill="none"
                    stroke={isSel ? "var(--accent)" : "var(--accent-ink)"}
                    strokeOpacity={isSel ? 1 : 0.6}
                    strokeWidth={isSel ? 2 : 1}
                  />
                )}
                <FootprintStatus id={id} x={sx(b.maxX) - 7} y={sy(b.minY) + 7} />
              </g>
            );
          })}
          {labelsOn && (
            <g className={`transition-opacity duration-150 ${visibilityClass(policy.labels)}`}>
              <FloorLabels doc={doc} v={v} selected={selected} />
            </g>
          )}
          {azimuth !== null && <ViewCone size={size} azimuth={azimuth} />}
          {ghost && (
            <rect
              x={sx(ghost.x - 1)}
              y={sy(ghost.y - 1)}
              width={2 * v.s}
              height={2 * v.s}
              rx={3}
              fill="var(--accent-soft)"
              stroke="var(--accent)"
              strokeDasharray="4 3"
            />
          )}
          {box && (
            <rect
              x={Math.min(sx(box.from.x), sx(box.to.x))}
              y={Math.min(sy(box.from.y), sy(box.to.y))}
              width={Math.abs(box.to.x - box.from.x) * v.s}
              height={Math.abs(box.to.y - box.from.y) * v.s}
              fill="var(--accent-soft)"
              stroke="var(--accent)"
            />
          )}
          <Rulers v={v} size={size} layout={layout} />
        </svg>
      )}

      <OverlayBand>
        <HoverPill canvas="plan" doc={doc} />
        <SnapChip canvas="plan" />
        <ShortcutHud canvas="plan" />
        <ColourLegend canvas="plan" doc={doc} />
        <div
          className="absolute bottom-4 left-10 flex flex-col items-start gap-0.5"
          role="img"
          aria-label={t("layout.scaleBar", { n: scaleBar })}
        >
          <span className="font-mono text-11 text-faint">
            {t("layout.metres", { n: scaleBar })}
          </span>
          <span
            className="block h-1 border-x border-b border-muted-foreground"
            style={{ width: scaleBar * v.s }}
          />
        </div>
        <div
          className={`absolute bottom-3 left-1/2 -translate-x-1/2 transition-opacity duration-150 ${visibilityClass(policy.chromeInteractive ? "shown" : "faded")}`}
        >
          <FloatingDock label={t("spatial.dock")}>
            <DockButton
              label={t("layout.zoomOut")}
              icon={<Minus />}
              data-handle="layout:zoom-out"
              onClick={() => navigate(zoomPlanAt(v, 1 / 1.25, size.w / 2, size.h / 2))}
            />
            <span className="w-14 text-center font-mono text-11 text-muted-foreground tnum">
              {t("layout.scale", { n: fmt(v.s, 0) })}
            </span>
            <DockButton
              label={t("layout.zoomIn")}
              icon={<Plus />}
              data-handle="layout:zoom-in"
              onClick={() => navigate(zoomPlanAt(v, 1.25, size.w / 2, size.h / 2))}
            />
            <DockCommand commands={commands} id="camera.fitScene" />
            <DockCommand commands={commands} id="camera.frameSelection" />
            <DockSeparator />
            <ColourByMenu canvas="plan" />
            <DockCommand commands={commands} id="view.labels" active={labelsOn} />
            <DockCommand commands={commands} id="view.split" active={split} />
            <DockCommand commands={commands} id="view.shortcuts" active={hudOpen} />
          </FloatingDock>
        </div>
        {movingNow.length > 0 && moveBefore.current && (
          <FloatingCard
            className="absolute top-14 left-1/2 flex -translate-x-1/2 flex-col gap-0.5 px-3 py-2"
            role="status"
          >
            {movingNow.map((m) => {
              const b = moveBefore.current?.before.find((x) => x.id === m.id);
              return (
                <span key={m.id} className="font-mono text-11 tnum">
                  <span className="text-muted-foreground">{m.name}</span> {fmt(b?.length ?? 0, 1)} →{" "}
                  <span className="text-accent-ink">
                    {t("layout.metres", { n: fmt(m.length, 1) })}
                  </span>
                  <span className="text-faint">{t("layout.travel")}</span>
                  {formatDuration(b?.seconds ?? 0)} →{" "}
                  <span className="text-accent-ink">{formatDuration(m.seconds)}</span>
                </span>
              );
            })}
            <span className="text-11 text-faint">{t("layout.movingNote")}</span>
          </FloatingCard>
        )}
      </OverlayBand>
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
        stroke="var(--accent)"
        strokeWidth={1.5}
        fill="none"
        opacity={0.8}
      />
      <circle cx={ex} cy={ey} r={4} fill="var(--accent)" />
      <circle cx={cx} cy={cy} r={2.5} fill="var(--accent-ink)" />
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
  const xs = Array.from({ length: Math.floor(layout.width / 5) + 1 }, (_, i) => i * 5);
  const ys = Array.from({ length: Math.floor(layout.depth / 5) + 1 }, (_, i) => i * 5);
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

/**
 * Every name on the floor in one layer, so nothing paints over a label: blocks are named
 * outside their footprint, paths at their midpoint, areas in their corner.
 */
function FloorLabels({
  doc,
  v,
  selected,
}: {
  doc: ModelDocument;
  v: PlanView;
  selected: ReadonlySet<string>;
}) {
  const layout = doc.layout;
  const sx = (x: number) => v.tx + x * v.s;
  const sy = (y: number) => v.ty + y * v.s;

  const areas = layout.areas.map((a) => ({
    id: a.id,
    text: a.name,
    box: { x: sx(a.x) + 6, y: sy(a.y) + 3, w: estimateWidth(a.name), h: 14 } satisfies Box,
  }));
  const footprints: Obstacle[] = doc.order.flatMap((id) => {
    const b = footprintBounds(layout.footprints, [id]);
    if (!b || !doc.blocks[id]) return [];
    return [
      {
        id,
        box: {
          x: sx(b.minX),
          y: sy(b.minY),
          w: (b.maxX - b.minX) * v.s,
          h: (b.maxY - b.minY) * v.s,
        },
      },
    ];
  });
  const requests: LabelRequest[] = [
    ...footprints.map((f) => ({ id: f.id, text: doc.blocks[f.id]?.name ?? f.id, anchor: f.box })),
    ...layout.paths.map((p) => {
      const pts = pathPoints(layout, p);
      const mid = pointAlong(pts, 0.5);
      const thick = p.via.length === 0 ? Math.max(6, v.s * 0.7) : 2;
      return {
        id: `path:${p.id}`,
        text: `${p.name} · ${fmt(polylineLength(pts), 1)} m`,
        anchor: { x: sx(mid.x) - 12, y: sy(mid.y) - thick / 2, w: 24, h: thick },
      };
    }),
  ];
  const placed = placeLabels(
    requests,
    footprints,
    areas.map((a) => a.box),
  );
  const halo = {
    stroke: "var(--bg)",
    strokeWidth: 3,
    strokeLinejoin: "round" as const,
    paintOrder: "stroke",
  };

  return (
    <g className="pointer-events-none" data-handle="layout:labels">
      {areas.map((a) => (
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
      {placed.map((l) => {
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
                selected.has(l.id)
                  ? "var(--accent-ink)"
                  : isPath
                    ? "var(--text-muted)"
                    : "var(--text)"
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

/** A footprint's live state dot; the only part of the plan that re-renders during a run. */
function FootprintStatus({ id, x, y }: { id: string; x: number; y: number }) {
  const state = useBlockLive(id, (b) => b.state);
  return state ? (
    <circle cx={x} cy={y} r={3.5} fill={STATE_VAR[state]} stroke="var(--bg)" strokeWidth={1} />
  ) : null;
}
