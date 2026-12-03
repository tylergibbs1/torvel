import {
  ContextMenu,
  floatingPill,
  floatingSurface,
  IconButton,
  type MenuEntry,
  Pressable,
  Separator,
  Tooltip,
  useToast,
} from "@unbuilt/ui";
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  type Edge,
  MiniMap,
  type NodeChangeset,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
} from "@xyflow/react";
import { Box, Map as MapIcon, Maximize, Minus, Plus } from "lucide-react";
import {
  type DragEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { BLOCK_LABEL, type BlockKind, type PortId } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import type { ConnectRejection } from "../../state/document-ops.ts";
import { useDoc, useModelStore } from "../../state/model-store.ts";
import { useRun } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { BlockIcon } from "../BlockIcon.tsx";
import { type CommandSpec, findCommand, useCommands } from "../commands.tsx";
import { DRAG_MIME } from "../LeftRail.tsx";
import { type BlockFlowNode, BlockNode } from "./BlockNode.tsx";
import { FlowEdge, type FlowEdgeType, UsesEdge, type UsesEdgeType } from "./edges.tsx";
import { blockBounds, fitViewport, NODE_H, NODE_W } from "./geometry.ts";

const nodeTypes = { block: BlockNode };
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

function commandEntry(c: CommandSpec, danger = false): MenuEntry {
  const Icon = c.icon;
  return {
    label: c.label,
    icon: <Icon />,
    ...(c.keys[0] ? { shortcut: c.keys[0] } : {}),
    danger,
    disabled: !c.enabled.ok,
    onSelect: c.run,
  };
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
  const runActive = useRun(
    (s) => s.slow !== null && (s.slow.status === "running" || s.slow.status === "paused"),
  );
  const toast = useToast();
  const flow = useReactFlow();

  const selected = useMemo(() => new Set(selection), [selection]);
  const { wrapper, fitToView, userMoved } = useDefaultViewport(doc);

  const nodes = useMemo(
    (): BlockFlowNode[] =>
      doc.order.flatMap((id) => {
        const block = doc.blocks[id];
        const pos = doc.diagram[id];
        if (!block || !pos) return [];
        return [
          {
            id,
            type: "block" as const,
            position: pos,
            data: { block },
            selected: selected.has(id),
            width: NODE_W,
            height: NODE_H,
            measured: { width: NODE_W, height: NODE_H },
            ariaLabel: `${BLOCK_LABEL[block.kind]} ${block.name}`,
          },
        ];
      }),
    [doc, selected],
  );

  const edges = useMemo((): Edge[] => {
    const flowEdges: FlowEdgeType[] = doc.connections.map((c) => {
      const from = doc.blocks[c.from];
      const bound = c.path ? doc.layout.paths.find((p) => p.id === c.path) : undefined;
      const label =
        from?.kind === "router"
          ? `${Math.round((c.fromPort === "outT" ? from.probabilityTrue : 1 - from.probabilityTrue) * 100)}%`
          : undefined;
      return {
        id: c.id,
        type: "flow",
        source: c.from,
        sourceHandle: c.fromPort,
        target: c.to,
        targetHandle: "in",
        selected: selected.has(c.id),
        data: { ...(label ? { label } : {}), ...(bound ? { bound: bound.name } : {}) },
      };
    });
    const uses: UsesEdgeType[] = doc.order.flatMap((id) => {
      const b = doc.blocks[id];
      if (b?.kind !== "processor") return [];
      return b.resources
        .filter((r) => doc.blocks[r.pool])
        .map((r) => ({
          id: `uses:${r.pool}:${id}`,
          type: "uses" as const,
          source: r.pool,
          sourceHandle: "res",
          target: id,
          targetHandle: "res",
          selectable: false,
          focusable: false,
          deletable: false,
          data: {},
        }));
    });
    return [...flowEdges, ...uses];
  }, [doc, selected]);

  const onNodesChange = useCallback(
    (changes: NodeChangeset<BlockFlowNode>) => {
      const moves: Record<string, { x: number; y: number }> = {};
      for (const ch of changes.getByType("position")) {
        if (ch.position) moves[ch.id] = ch.position;
      }
      if (Object.keys(moves).length > 0 && store.getState().history.gestureBase !== null) {
        store.getState().moveDiagramTransient(moves);
      }
    },
    [store],
  );

  const onDrop = useCallback(
    (e: DragEvent) => {
      const kind = e.dataTransfer.getData(DRAG_MIME) as BlockKind;
      if (!kind) return;
      e.preventDefault();
      const p = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const id = store.getState().addBlock(kind, { x: p.x - NODE_W / 2, y: p.y - NODE_H / 2 });
      useUi.getState().select([id]);
    },
    [flow, store],
  );

  const menu: MenuEntry[] =
    selection.length > 0
      ? [
          commandEntry(findCommand(commands, "edit.rename")),
          commandEntry(findCommand(commands, "edit.duplicate")),
          { kind: "separator" },
          {
            label: t("canvas.showLayout"),
            icon: <MapIcon />,
            onSelect: () => useUi.getState().setTab("layout"),
          },
          {
            label: t("canvas.show3d"),
            icon: <Box />,
            onSelect: () => useUi.getState().setTab("3d"),
          },
          { kind: "separator" },
          commandEntry(findCommand(commands, "edit.delete"), true),
        ]
      : (["source", "queue", "processor", "router", "sink"] as const).map((kind) => ({
          label: t("palette.add", { kind: BLOCK_LABEL[kind] }),
          icon: <BlockIcon kind={kind} />,
          onSelect: () => {
            const c = flow.screenToFlowPosition({
              x: window.innerWidth / 2,
              y: window.innerHeight / 2,
            });
            useUi.getState().select([store.getState().addBlock(kind, c)]);
          },
        }));

  return (
    <ContextMenu entries={menu} className="relative block h-full w-full">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: drop target for palette drags; clicking a palette tile is the keyboard path */}
      <div
        ref={wrapper}
        className="h-full w-full"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(DRAG_MIME)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }
        }}
        onDrop={onDrop}
      >
        <ReactFlow<BlockFlowNode, Edge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          forceColorMode={theme}
          onNodesChange={onNodesChange}
          onNodeDragStart={() => store.getState().beginGesture()}
          onNodeDragStop={() => store.getState().endGesture("Move")}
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
          onNodeDoubleClick={(_, node) => useUi.getState().setRenaming(node.id)}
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
          connectionLineType={ConnectionLineType.SmoothStep}
          connectionLineStyle={{ stroke: "var(--accent)", strokeWidth: 1 }}
          deleteKeyCode={null}
          selectionKeyCode="Shift"
          multiSelectionKeyCode={["Meta", "Control"]}
          snapToGrid
          snapGrid={[16, 16]}
          minZoom={0.25}
          maxZoom={2.5}
          onInit={() => fitToView()}
          onMoveStart={(event) => {
            // Programmatic moves (fit, zoom buttons) pass null; only the user's own pan/zoom counts.
            if (event) userMoved.current = true;
          }}
        >
          <Background variant={BackgroundVariant.Dots} gap={16} size={1} color="var(--grid-dot)" />
          <MiniMap
            pannable
            zoomable
            ariaLabel={t("canvas.minimap")}
            nodeColor={() => "var(--surface-3)"}
            nodeStrokeColor={(n) => (n.selected ? "var(--accent)" : "var(--line-strong)")}
            nodeBorderRadius={3}
            className={`overflow-hidden rounded-xl ${floatingSurface}`}
            maskColor="var(--scrim)"
            style={{ width: 168, height: 104 }}
          />
          <ZoomControls fitToView={fitToView} userMoved={userMoved} />
        </ReactFlow>
        {runActive && (
          <div
            className={`pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 text-muted-foreground ${floatingPill}`}
            data-handle="canvas:snapshot-banner"
          >
            {t("canvas.snapshot")}
          </div>
        )}
        {doc.order.length === 0 && <EmptyCanvas />}
      </div>
    </ContextMenu>
  );
}

/**
 * Keeps the canvas at the readable default view (see `fitViewport`) as the container resizes,
 * until the user pans or zooms. Fit re-enables it.
 */
function useDefaultViewport(doc: ReturnType<typeof useDoc>) {
  const flow = useReactFlow();
  const wrapper = useRef<HTMLDivElement>(null);
  const userMoved = useRef(false);
  const bounds = useMemo(
    () => blockBounds(doc.order.flatMap((id) => (doc.diagram[id] ? [doc.diagram[id]] : []))),
    [doc],
  );
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;

  const fitToView = useCallback(
    (duration?: number) => {
      const el = wrapper.current;
      if (!el || el.clientWidth === 0) return;
      const vp = fitViewport(boundsRef.current, { width: el.clientWidth, height: el.clientHeight });
      void flow.setViewport(vp, duration ? { duration } : undefined);
    },
    [flow],
  );

  useLayoutEffect(() => {
    const el = wrapper.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (!userMoved.current) fitToView();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitToView]);

  // A document that arrives after mount (server load) gets the default view too.
  const hasBlocks = bounds !== null;
  useEffect(() => {
    if (hasBlocks && !userMoved.current) fitToView();
  }, [hasBlocks, fitToView]);

  return { wrapper, fitToView, userMoved };
}

function ZoomControls({
  fitToView,
  userMoved,
}: {
  fitToView: (duration?: number) => void;
  userMoved: RefObject<boolean>;
}) {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  const manual = () => {
    userMoved.current = true;
  };
  return (
    <div
      className={`absolute bottom-3 left-3 z-10 flex items-center gap-0.5 rounded-full p-1 [&_button]:rounded-full ${floatingSurface}`}
    >
      <Tooltip content={t("canvas.zoomOut")}>
        <IconButton
          size="sm"
          label={t("canvas.zoomOut")}
          data-handle="canvas:zoom-out"
          icon={<Minus />}
          onClick={() => {
            manual();
            void flow.zoomOut({ duration: 150 });
          }}
        />
      </Tooltip>
      <Pressable
        variant="trigger"
        onClick={() => {
          manual();
          void flow.zoomTo(1, { duration: 150 });
        }}
        className="h-6 w-11 justify-center font-mono text-11 tnum"
        aria-label={t("canvas.zoomReset")}
        data-handle="canvas:zoom-reset"
      >
        {t("canvas.zoomPct", { n: Math.round(zoom * 100) })}
      </Pressable>
      <Tooltip content={t("canvas.zoomIn")}>
        <IconButton
          size="sm"
          label={t("canvas.zoomIn")}
          data-handle="canvas:zoom-in"
          icon={<Plus />}
          onClick={() => {
            manual();
            void flow.zoomIn({ duration: 150 });
          }}
        />
      </Tooltip>
      <Separator orientation="vertical" className="mx-0.5 h-4 data-vertical:self-center" />
      <Tooltip content={t("canvas.fit")} shortcut="Shift+1">
        <IconButton
          size="sm"
          label={t("canvas.fit")}
          data-handle="canvas:fit"
          icon={<Maximize />}
          onClick={() => {
            userMoved.current = false;
            fitToView(200);
          }}
        />
      </Tooltip>
    </div>
  );
}

function EmptyCanvas() {
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center">
      <div className="flex max-w-xs flex-col items-center gap-2 text-center">
        <BlockIcon kind="source" className="size-6 text-faint" />
        <div className="text-13 font-medium">{t("canvas.emptyTitle")}</div>
        <p className="text-12 text-muted-foreground">{t("canvas.emptyBody")}</p>
      </div>
    </div>
  );
}
