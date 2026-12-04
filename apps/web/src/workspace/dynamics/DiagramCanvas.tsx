import {
  Background,
  BackgroundVariant,
  type Edge,
  type EdgeTypes,
  MarkerType,
  type Node,
  type NodeChangeset,
  type NodeTypes,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { useUi } from "../../state/ui-store.ts";
import { FLOW_WHEEL } from "../canvas/wheel.ts";

type Point = { x: number; y: number };

export interface DiagramProps<N extends Node> {
  readonly label: string;
  readonly nodes: readonly N[];
  readonly edges: readonly Edge[];
  readonly nodeTypes: NodeTypes;
  readonly edgeTypes: EdgeTypes;
  readonly selected: string | null;
  onSelect(id: string | null): void;
  /** A drag ended: where each moved node now sits. Dragged nodes hold still until it settles. */
  onMoved(moves: ReadonlyMap<string, Point>): Promise<void>;
  /** The user drew a connection from one node to another. */
  onConnect(source: string, target: string): void;
  /** The diagram point at the middle of the visible area, for placing a new node. */
  readonly centre: { current: (() => Point) | null };
  readonly children?: ReactNode;
}

/**
 * One React Flow diagram for the stock-and-flow and statechart editors: the canvases' shared
 * wheel mapping, a dot grid, arrowheads, and drags that end in one move. Positions live on the
 * server; while a drag runs the dragged nodes follow the pointer locally.
 */
export function DiagramCanvas<N extends Node>(props: DiagramProps<N>) {
  return (
    <ReactFlowProvider>
      <Diagram {...props} />
    </ReactFlowProvider>
  );
}

function Diagram<N extends Node>({
  label,
  nodes,
  edges,
  nodeTypes,
  edgeTypes,
  selected,
  onSelect,
  onMoved,
  onConnect,
  centre,
  children,
}: DiagramProps<N>) {
  const theme = useUi((s) => s.theme);
  const flow = useReactFlow();
  const [dragging, setDragging] = useState<ReadonlyMap<string, Point>>(new Map());
  const box = useRef<HTMLDivElement>(null);
  centre.current = () => {
    const { x, y, zoom } = flow.getViewport();
    const w = box.current?.clientWidth ?? 0;
    const h = box.current?.clientHeight ?? 0;
    return { x: Math.round((w / 2 - x) / zoom), y: Math.round((h / 2 - y) / zoom) };
  };
  const shown = useMemo(
    () =>
      nodes.map((n) => ({
        ...n,
        position: dragging.get(n.id) ?? n.position,
        selected: n.id === selected,
      })),
    [nodes, dragging, selected],
  );
  const lines = useMemo(
    () =>
      edges.map((e) => ({
        ...e,
        selected: e.id === selected,
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
      })),
    [edges, selected],
  );
  const onNodesChange = (changes: NodeChangeset<N>) => {
    const moved = [...changes].flatMap((c) =>
      c.type === "position" && c.position ? [[c.id, c.position] as const] : [],
    );
    if (moved.length > 0) setDragging((d) => new Map([...d, ...moved]));
  };
  return (
    <div ref={box} className="absolute inset-0" data-handle="dynamics:canvas">
      <ReactFlow<N, Edge>
        aria-label={label}
        nodes={shown}
        edges={lines}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        forceColorMode={theme}
        onNodesChange={onNodesChange}
        onNodeDragStop={() => {
          if (dragging.size === 0) return;
          void onMoved(dragging).finally(() => setDragging(new Map()));
        }}
        onNodeClick={(_, node) => onSelect(node.id)}
        onEdgeClick={(_, edge) => onSelect(edge.id)}
        onPaneClick={() => onSelect(null)}
        onConnect={(c) => {
          if (c.source !== c.target) onConnect(c.source, c.target);
        }}
        deleteKeyCode={null}
        snapToGrid
        snapGrid={[16, 16]}
        {...FLOW_WHEEL}
        minZoom={0.2}
        maxZoom={2.5}
        fitView
        // A diagram of two or three nodes stays at reading size instead of filling the stage.
        fitViewOptions={{ maxZoom: 1 }}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={16} size={1} color="var(--grid-dot)" />
      </ReactFlow>
      {children}
    </div>
  );
}
