import {
  ContextMenu,
  cx,
  DockSeparator,
  FloatingDock,
  floatingPill,
  floatingSurface,
  Pressable,
  useToast,
} from "@torvel/ui";
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  type Edge,
  type EdgeChangeset,
  MiniMap,
  type MiniMapNodeProps,
  type NodeChangeset,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
} from "@xyflow/react";
import {
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { isLiveStatus, isRecordedStatus } from "../../data/status-sets.ts";
import type { BlockKind, PortId, XY } from "../../data/types.ts";
import { timings } from "../../lib/timings.ts";
import { t } from "../../locales/t.ts";
import type { ConnectRejection } from "../../state/document-ops.ts";
import { useDoc, useModelStore } from "../../state/model-store.ts";
import { useRun } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { GESTURE, SELECTION } from "../canvas/accent.ts";
import { useLiveStates } from "../canvas/accessible-names.ts";
import type { Guide } from "../canvas/align-guides.ts";
import { cameraCommands } from "../canvas/camera-bus.ts";
import { commandMenu } from "../canvas/command-menu.tsx";
import { DockCommand } from "../canvas/DockCommand.tsx";
import { GuideLines } from "../canvas/GuideLines.tsx";
import { GESTURE_KEY_VARS, listenForCancel } from "../canvas/gesture-keys.ts";
import type { InteractionEvent } from "../canvas/interaction-state.ts";
import { Anchored, OverlayLayout } from "../canvas/OverlayLayout.tsx";
import { type OverlayVisibility, overlayPolicy } from "../canvas/overlay-policy.ts";
import { GestureChip, ToolHint, useInteraction, visibilityClass } from "../canvas/overlays.tsx";
import { ADORNMENT, adornmentVars, asZoom, toCanvas } from "../canvas/screen-space.ts";
import { useSpatial } from "../canvas/spatial-store.ts";
import { FLOW_WHEEL } from "../canvas/wheel.ts";
import { ColourByMenu, ColourLegend } from "../colour-by/ColourBy.tsx";
import type { ColourField } from "../colour-by/field.ts";
import { watchColourField } from "../colour-by/live.ts";
import { findCommand, useCommands, useEditing } from "../commands.tsx";
import { DRAG_MIME } from "../LeftRail.tsx";
import { type BlockFlowNode, BlockNode } from "./BlockNode.tsx";
import { FlowEdge, UsesEdge } from "./edges.tsx";
import { alignFlowMove } from "./flow-align.ts";
import { applySelect, readFlowChanges } from "./flow-changes.ts";
import { flowEvents } from "./flow-interaction.ts";
import { isFlowArrow, nextBlock } from "./flow-keyboard.ts";
import { flowEdges, flowNodes } from "./flow-nodes.ts";
import {
  blockBounds,
  type FitPolicy,
  fitViewport,
  NODE_H,
  NODE_W,
  nodeDetail,
  type Rect,
  USER_MIN_ZOOM,
} from "./geometry.ts";
import { EmptyFlowchart } from "./StartCard.tsx";

const nodeTypes = { block: BlockNode };
const NONE: readonly string[] = [];
const edgeTypes = { flow: FlowEdge, uses: UsesEdge };

function rejectionMessage(r: ConnectRejection): string {
  switch (r.reason) {
    case "notBlocks":
      return t("connect.notBlocks");
    case "self":
      return t("connect.self");
    case "noOutput":
      return t("connect.noOutput", { name: r.name });
    case "noInput":
      return t("connect.noInput", { name: r.name });
  }
}

/** Sends React Flow's gestures to the flowchart's interaction state (see flow-interaction.ts). */
const send = (events: readonly InteractionEvent[]) => {
  const dispatch = useSpatial.getState().dispatch;
  for (const e of events) dispatch("process", e);
};

/**
 * React Flow's selection requests, applied only while a box selection is in progress: that is
 * the one gesture that reports selection through changes alone. Clicks select through
 * `onNodeClick` / `onPaneClick`, which know about Shift and ⌘.
 */
const boxSelect = (select: ReadonlyMap<string, boolean>) => {
  if (useSpatial.getState().interaction.process.kind !== "box-select") return;
  const ui = useUi.getState();
  const next = applySelect(ui.selection, select);
  if (next !== ui.selection) ui.select([...next]);
};

/** Alt held right now: the drag moves freely, past the grid and the alignment guides. */
function useAltHeld() {
  const ref = useRef(false);
  const [held, setHeld] = useState(false);
  const set = useCallback((on: boolean) => {
    if (ref.current === on) return;
    ref.current = on;
    setHeld(on);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => set(e.altKey);
    const blur = () => set(false);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      window.removeEventListener("blur", blur);
    };
  }, [set]);
  return { held, ref, set };
}

export function ProcessCanvas() {
  return (
    <ReactFlowProvider>
      <Canvas />
    </ReactFlowProvider>
  );
}

function Canvas() {
  const doc = useDoc();
  const store = useModelStore();
  const selection = useUi((s) => s.selection);
  const commands = useCommands();
  const theme = useUi((s) => s.theme);
  const toast = useToast();
  const flow = useReactFlow();
  const edits = useEditing();

  const interaction = useInteraction("process");
  const policy = overlayPolicy(interaction);
  const alt = useAltHeld();
  const [guides, setGuides] = useState<readonly Guide[]>([]);
  const selected = useMemo(() => new Set(selection), [selection]);
  const { wrapper, fitToView, view, bounds } = useDefaultViewport(doc);
  useColourPaint(wrapper, doc, theme);
  useAdornmentScale(wrapper);

  const states = useLiveStates();
  const dragged = interaction.kind === "moving" ? interaction.ids : NONE;
  const nodes = useMemo(
    () => flowNodes(doc, selected, states, dragged),
    [doc, selected, states, dragged],
  );
  const edges = useMemo(() => flowEdges(doc, selected), [doc, selected]);

  const onNodesChange = useCallback(
    (changes: NodeChangeset<BlockFlowNode>) => {
      const { moves, select } = readFlowChanges(changes);
      boxSelect(select);
      if (Object.keys(moves).length === 0 || store.getState().history.gestureBase === null) return;
      if (alt.ref.current) {
        setGuides([]);
        store.getState().moveDiagramTransient(moves);
        return;
      }
      const threshold = toCanvas(ADORNMENT.snapDistance, asZoom(flow.getZoom()));
      const aligned = alignFlowMove(store.getState().history.present.diagram, moves, threshold);
      setGuides(aligned.guides);
      store.getState().moveDiagramTransient(aligned.moves);
    },
    [store, flow, alt.ref],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<Edge>) => boxSelect(readFlowChanges(changes).select),
    [],
  );

  /** Ends a block drag in progress without moving anything: Esc (gesture-keys.ts). */
  const stopDragCancel = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDragCancel.current?.(), []);

  const flowAt = (e: { clientX: number; clientY: number }): XY =>
    flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });

  const onDrop = useCallback(
    (e: DragEvent) => {
      const kind = e.dataTransfer.getData(DRAG_MIME) as BlockKind;
      if (!kind || !edits.ok) return;
      e.preventDefault();
      const p = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const id = store.getState().addBlock(kind, { x: p.x - NODE_W / 2, y: p.y - NODE_H / 2 });
      useUi.getState().select([id]);
    },
    [flow, store, edits.ok],
  );

  const [announcement, setAnnouncement] = useState("");
  /** Keyboard on a focused block: arrows travel, Enter selects, Delete removes (and says so). */
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>(".react-flow__node")?.dataset.id;
    if (!id) return;
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (isFlowArrow(e.key)) {
      const next = nextBlock(store.getState().history.present, id, e.key);
      wrapper.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${next}"]`)?.focus();
      handled();
    } else if (e.key === "Enter" || e.key === " ") {
      const ui = useUi.getState();
      if (e.shiftKey || e.metaKey || e.ctrlKey) ui.toggleSelected(id);
      else ui.select([id]);
      handled();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      const ui = useUi.getState();
      if (!ui.selection.includes(id)) ui.select([id]);
      const present = store.getState().history.present;
      const names = useUi
        .getState()
        .selection.map((x) => present.blocks[x]?.name)
        .filter(Boolean)
        .join(", ");
      store.getState().deleteObjects(useUi.getState().selection);
      ui.select([]);
      setAnnouncement(t("a11y.deleted", { name: names }));
      handled();
    }
  };

  // Both menus come from the command registry: same labels, shortcuts and disabled reasons.
  const menu =
    selection.length > 0
      ? commandMenu(commands, [
          "edit.rename",
          "edit.duplicate",
          "-",
          "edit.cut",
          "edit.copy",
          "edit.paste",
          "-",
          "view.layout",
          "view.3d",
          "-",
          { id: "edit.delete", danger: true },
        ])
      : commandMenu(commands, [
          "edit.insert",
          "edit.paste",
          "edit.selectAll",
          "-",
          "camera.fitScene",
          "view.zoomIn",
          "view.zoomOut",
          "view.zoomReset",
          "-",
          "view.minimap",
        ]);

  return (
    <ContextMenu entries={menu} className="group/process relative block h-full w-full">
      <div
        ref={wrapper}
        className="group/flow h-full w-full"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(DRAG_MIME)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }
        }}
        onDrop={onDrop}
        onKeyDown={onKeyDown}
        role="application"
        aria-label={t("a11y.flowchart")}
      >
        <ReactFlow<BlockFlowNode, Edge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          forceColorMode={theme}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeDragStart={(e, node, dragged) => {
            if ("altKey" in e) alt.set(e.altKey);
            store.getState().beginGesture();
            stopDragCancel.current = listenForCancel(() => {
              stopDragCancel.current = null;
              // React Flow keeps dragging until release; with the gesture gone its position
              // changes are ignored (onNodesChange) and the drop records nothing.
              store.getState().cancelGesture();
              setGuides([]);
              send([{ type: "cancel" }]);
            });
            send(
              flowEvents.nodeDragStart(
                node.id,
                dragged.map((n) => n.id),
                flowAt("clientX" in e ? e : { clientX: 0, clientY: 0 }),
              ),
            );
          }}
          onNodeDragStop={() => {
            stopDragCancel.current?.();
            stopDragCancel.current = null;
            store.getState().endGesture("Move");
            setGuides([]);
            send(flowEvents.nodeDragStop());
          }}
          onNodeMouseEnter={(_, node) => send(flowEvents.nodeEnter(node.id))}
          onNodeMouseLeave={() => send(flowEvents.nodeLeave())}
          onSelectionStart={(e) => send(flowEvents.selectionStart(flowAt(e)))}
          onSelectionEnd={() => send(flowEvents.selectionEnd())}
          onConnectStart={(_, p) => {
            if (p.nodeId) send(flowEvents.connectStart(p.nodeId));
          }}
          onConnectEnd={() => send(flowEvents.connectEnd())}
          onSelectionChange={({ nodes: n, edges: e }) =>
            useUi.getState().select([...n.map((x) => x.id), ...e.map((x) => x.id)])
          }
          onNodeClick={(e, node) => {
            const ui = useUi.getState();
            if (e.metaKey || e.ctrlKey || e.shiftKey) ui.toggleSelected(node.id);
            else ui.select([node.id]);
          }}
          onEdgeClick={(_, edge) => useUi.getState().select([edge.id])}
          onPaneClick={() => useUi.getState().select([])}
          onNodeDoubleClick={(_, node) => {
            if (edits.ok) useUi.getState().setRenaming(node.id);
          }}
          onNodeContextMenu={(_, node) => {
            if (!useUi.getState().selection.includes(node.id)) useUi.getState().select([node.id]);
          }}
          onPaneContextMenu={() => useUi.getState().select([])}
          onConnect={(c) => {
            const result = store
              .getState()
              .connect(c.source, (c.sourceHandle ?? "out") as PortId, c.target);
            if (!result.ok)
              toast({ title: t("connect.failed"), description: rejectionMessage(result) });
          }}
          isValidConnection={(c) => c.source !== c.target}
          // Viewer mode: blocks stay selectable and inspectable, but do not move or connect.
          nodesDraggable={edits.ok}
          nodesConnectable={edits.ok}
          connectionLineType={ConnectionLineType.SmoothStep}
          connectionLineStyle={{ stroke: GESTURE.stroke, strokeWidth: 1 }}
          deleteKeyCode={null}
          // Our own keys (onKeyDown): arrows travel along connections instead of nudging blocks.
          disableKeyboardA11y
          selectionKeyCode="Shift"
          multiSelectionKeyCode={["Meta", "Control"]}
          snapToGrid={!alt.held}
          snapGrid={[16, 16]}
          {...FLOW_WHEEL}
          minZoom={USER_MIN_ZOOM}
          maxZoom={2.5}
          onInit={() => {
            fitToView("open");
            timings.endAfterPaint("projectOpen");
          }}
          onMoveStart={(event) => {
            // Programmatic moves (fit, zoom commands) pass null; only the user's own pan/zoom counts.
            if (!event) return;
            view.current = "user";
            // A wheel zoom is a single step, not a drag: chrome stays put.
            if (event.type !== "wheel") send(flowEvents.paneMoveStart());
          }}
          onMoveEnd={() => send(flowEvents.paneMoveEnd())}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={16} size={1} color="var(--grid-dot)" />
          <AdornmentScale wrapper={wrapper} />
          <FlowGuides guides={guides} />
        </ReactFlow>
        <OverlayLayout
          canvas="process"
          overlays={
            <>
              <div
                className={cx("transition-opacity duration-150", visibilityClass(policy.chrome))}
              >
                <ColourLegend canvas="process" doc={doc} />
              </div>
              <SnapshotBanner />
              {policy.snapChip === "shown" && (
                <GestureChip
                  canvas="process"
                  free={alt.held}
                  value={alt.held ? t("spatial.free") : t("canvas.snapGrid")}
                  hint={t("canvas.snapGridHint", GESTURE_KEY_VARS)}
                />
              )}
              <OverviewHint />
              <ProcessDock chrome={policy.chrome} />
              <AutoMinimap
                bounds={bounds}
                wrapper={wrapper}
                className={cx("transition-opacity duration-150", visibilityClass(policy.chrome))}
              />
            </>
          }
        />
        <EmptyFlowchart blockCount={doc.order.length} />
        <div className="sr-only" role="status" aria-live="polite" data-handle="process:announcer">
          {announcement}
        </div>
      </div>
    </ContextMenu>
  );
}

/**
 * Keeps the canvas at a fitted view (see `fitViewport`) as the container resizes: the open view
 * at first, every block after "Fit scene", and neither once the user pans or zooms.
 */
function useDefaultViewport(doc: ReturnType<typeof useDoc>) {
  const flow = useReactFlow();
  const wrapper = useRef<HTMLDivElement>(null);
  const view = useRef<FitPolicy | "user">("open");
  const bounds = useMemo(
    () => blockBounds(doc.order.flatMap((id) => (doc.diagram[id] ? [doc.diagram[id]] : []))),
    [doc],
  );
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;

  const fitToView = useCallback(
    (policy: FitPolicy, duration?: number) => {
      view.current = policy;
      const el = wrapper.current;
      if (!el || el.clientWidth === 0) return;
      const vp = fitViewport(
        boundsRef.current,
        { width: el.clientWidth, height: el.clientHeight },
        policy,
      );
      void flow.setViewport(vp, duration ? { duration } : undefined);
    },
    [flow],
  );

  useLayoutEffect(() => {
    const el = wrapper.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (view.current !== "user") fitToView(view.current);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitToView]);

  // Fit and zoom commands (dock, ⌘K, keymap, context menu) while the flowchart is on screen.
  useEffect(
    () =>
      cameraCommands.on((cmd) => {
        if (useUi.getState().tab !== "process") return;
        if (cmd.type === "fit-scene") {
          // Fit scene shows every block, and keeps doing so as the canvas resizes.
          fitToView("all", 200);
        } else if (cmd.type === "zoom") {
          view.current = "user";
          void (cmd.direction > 0 ? flow.zoomIn : flow.zoomOut)({ duration: 150 });
        } else if (cmd.type === "zoom-reset") {
          view.current = "user";
          void flow.zoomTo(1, { duration: 150 });
        }
      }),
    [flow, fitToView],
  );

  // A document that arrives after mount (server load) gets the default view too.
  const hasBlocks = bounds !== null;
  useEffect(() => {
    if (hasBlocks && view.current !== "user") fitToView(view.current);
  }, [hasBlocks, fitToView]);

  return { wrapper, fitToView, view, bounds };
}

/**
 * Zoomed out past legible names (the overview, only ever by the user's own zoom), the hint line
 * says how to read them: zoom in, or hover a block for its name.
 */
function OverviewHint() {
  const overview = nodeDetail(useViewport().zoom) === "overview";
  return <ToolHint canvas="process" idle={overview ? t("canvas.overviewHint") : null} />;
}

/**
 * Writes the screen-space adornment sizes for the current zoom onto the canvas wrapper, so the
 * selection ring and ports stay the same size on screen (see canvas/screen-space.ts). Writes CSS
 * variables directly: a zoom gesture re-renders nothing but `AdornmentScale`.
 *
 * Two writers, because a child's layout effect runs before its parent's ref is attached: the
 * component that renders the wrapper writes the first sizes (its ref is attached by then), and
 * `AdornmentScale` inside React Flow writes every zoom after. With the child alone, a canvas
 * that opened at exactly 100% never got sizes, and state glyphs grew over the block names.
 */
function useAdornmentScale(wrapper: RefObject<HTMLDivElement | null>) {
  const flow = useReactFlow();
  useLayoutEffect(() => {
    const el = wrapper.current;
    if (!el) throw new Error("the flowchart wrapper is not mounted");
    writeAdornments(el, flow.getViewport().zoom);
  }, [wrapper, flow]);
}

function AdornmentScale({ wrapper }: { wrapper: RefObject<HTMLDivElement | null> }) {
  const { zoom } = useViewport();
  useLayoutEffect(() => {
    // Unattached only on the first mount, which useAdornmentScale covers.
    if (wrapper.current) writeAdornments(wrapper.current, zoom);
  }, [wrapper, zoom]);
  return null;
}

function writeAdornments(el: HTMLElement, zoom: number): void {
  for (const [name, value] of Object.entries(adornmentVars(asZoom(zoom))))
    el.style.setProperty(name, value);
  // Cards drop their text below the 11px floor (geometry.ts `nodeDetail`), without re-rendering.
  el.dataset.detail = nodeDetail(zoom);
}

/** How long the snapshot banner shows when a run starts or the model is edited during one. */
const BANNER_MS = 4000;

/**
 * What the minimap dims outside the visible area: the stage colour in dark, a faint ink in
 * light (a dark scrim there greyed out the whole map and hid its blocks).
 */

/**
 * The minimap, only while it helps: when the diagram runs past the stage. One recipe: the
 * floating surface (React Flow's own minimap styles sit in a lower CSS layer, app.css).
 */
/** A block on the minimap; selection is marked the way the canvas marks it, with `data-selected`. */
export function MinimapNode(p: MiniMapNodeProps) {
  return (
    <rect
      data-selected={p.selected || undefined}
      x={p.x}
      y={p.y}
      width={p.width}
      height={p.height}
      rx={p.borderRadius}
      ry={p.borderRadius}
      fill={p.color}
      stroke={p.strokeColor}
      strokeWidth={p.strokeWidth}
      shapeRendering={p.shapeRendering}
      className={p.className}
      style={p.style}
    />
  );
}

function AutoMinimap({
  bounds,
  wrapper,
  className,
}: {
  bounds: Rect | null;
  wrapper: RefObject<HTMLDivElement | null>;
  className: string;
}) {
  const { x, y, zoom } = useViewport();
  const allowed = useSpatial((s) => s.minimap);
  const el = wrapper.current;
  const overflows =
    bounds !== null &&
    el !== null &&
    (x + bounds.x * zoom < 0 ||
      y + bounds.y * zoom < 0 ||
      x + (bounds.x + bounds.width) * zoom > el.clientWidth ||
      y + (bounds.y + bounds.height) * zoom > el.clientHeight);
  if (!overflows || !allowed) return null;
  return (
    <Anchored id="minimap">
      <MiniMap
        pannable
        zoomable
        ariaLabel={t("canvas.minimap")}
        nodeColor={() => "var(--surface-3)"}
        nodeStrokeColor={(n) => (n.selected ? SELECTION.stroke : "var(--line-strong)")}
        nodeBorderRadius={3}
        nodeComponent={MinimapNode}
        className={cx("pointer-events-auto overflow-hidden rounded-xl", floatingSurface, className)}
        // Outside the viewport is dimmed with the scrim token, as dialogs dim the app.
        maskColor="var(--scrim)"
        style={{ position: "static", margin: 0, width: 168, height: 104 }}
      />
    </Anchored>
  );
}

/** "Running a snapshot" for a few seconds when a run starts, and again on an edit during one. */
function SnapshotBanner() {
  const store = useModelStore();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flash = () => {
      clearTimeout(timer);
      setShown(true);
      timer = setTimeout(() => setShown(false), BANNER_MS);
    };
    const live = (s: ReturnType<typeof useRun.getState>) =>
      s.slow !== null && isLiveStatus(s.slow.status) && isRecordedStatus(s.slow.status);
    const offRun = useRun.subscribe((s, prev) => {
      if (live(s) && !live(prev)) flash();
      if (!live(s)) {
        clearTimeout(timer);
        setShown(false);
      }
    });
    const offDoc = store.subscribe((s, prev) => {
      if (s.history.present !== prev.history.present && live(useRun.getState())) flash();
    });
    return () => {
      clearTimeout(timer);
      offRun();
      offDoc();
    };
  }, [store]);
  if (!shown) return null;
  return (
    <Anchored id="snapshot">
      <div className={`text-muted-foreground ${floatingPill}`} data-handle="canvas:snapshot-banner">
        {t("canvas.snapshot")}
      </div>
    </Anchored>
  );
}

/**
 * Paints the "Colour by" field onto the flowchart without React renders: each block card's
 * left edge (`--colour-by`) and each connector's stroke and width.
 */
function useColourPaint(
  wrapper: RefObject<HTMLDivElement | null>,
  doc: ReturnType<typeof useDoc>,
  theme: "dark" | "light",
) {
  useEffect(() => {
    let last: ColourField | null = null;
    const paint = () => {
      const root = wrapper.current;
      if (!root || !last) return;
      const field = last;
      for (const el of root.querySelectorAll<HTMLElement>("[data-colour-object]")) {
        const e = field.objects.get(el.dataset.colourObject ?? "");
        if (e) el.style.setProperty("--colour-by", e.colour);
        else el.style.removeProperty("--colour-by");
      }
      for (const el of root.querySelectorAll<SVGGElement>(".react-flow__edge[data-id]")) {
        const e = field.connections.get(el.dataset.id ?? "");
        if (e) {
          el.style.setProperty("--xy-edge-stroke", e.colour);
          el.style.setProperty("--colour-width", `${(e.width * 2).toFixed(2)}px`);
        } else {
          el.style.removeProperty("--xy-edge-stroke");
          el.style.removeProperty("--colour-width");
        }
      }
    };
    let frame = 0;
    const off = watchColourField("process", doc, theme, (field) => {
      last = field;
      paint();
      // Cards and connectors React Flow mounts after this commit get painted on the next frame.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(paint);
    });
    return () => {
      off();
      cancelAnimationFrame(frame);
    };
  }, [wrapper, doc, theme]);
}

/**
 * Zoom, fit, "Colour by" and the minimap in the canvas dock, the same pattern as Layout and 3D.
 * Every button runs a registered command. It stays out of sight until the pointer is over the
 * canvas or focus is inside it, and steps back while a drag owns the pointer.
 */
function ProcessDock({ chrome }: { chrome: OverlayVisibility }) {
  const commands = useCommands();
  const minimap = useSpatial((s) => s.minimap);
  const { zoom } = useViewport();
  const reset = findCommand(commands, "view.zoomReset");
  return (
    <Anchored
      id="dock"
      className={cx("pointer-events-auto transition-opacity duration-150", visibilityClass(chrome))}
      data-handle="canvas:dock"
    >
      <FloatingDock label={t("spatial.dock")}>
        <DockCommand commands={commands} id="view.zoomOut" />
        {/* A fixed-width slot, so the buttons never shift as the zoom changes. */}
        <Pressable
          variant="trigger"
          onClick={reset.run}
          className="h-6 w-11 justify-center font-mono text-11 text-muted-foreground tnum"
          aria-label={reset.label}
          data-handle="canvas:zoom-reset"
        >
          {t("canvas.zoomPct", { n: Math.round(zoom * 100) })}
        </Pressable>
        <DockCommand commands={commands} id="view.zoomIn" />
        <DockCommand commands={commands} id="camera.fitScene" />
        <DockSeparator />
        <ColourByMenu canvas="process" />
        <DockCommand commands={commands} id="view.minimap" active={minimap} />
      </FloatingDock>
    </Anchored>
  );
}

/** Alignment guides while a block is dragged, over the flowchart in screen space. */
function FlowGuides({ guides }: { guides: readonly Guide[] }) {
  const { x, y, zoom } = useViewport();
  if (guides.length === 0) return null;
  return (
    <svg
      className="pointer-events-none absolute inset-0 z-10 size-full overflow-visible"
      aria-hidden
      data-handle="process:guides"
    >
      <GuideLines guides={guides} toScreen={(p) => ({ x: x + p.x * zoom, y: y + p.y * zoom })} />
    </svg>
  );
}
