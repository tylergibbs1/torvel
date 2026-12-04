import { cx, Icon } from "@torvel/ui";
import {
  BaseEdge,
  type Edge,
  EdgeLabelRenderer,
  type EdgeProps,
  getBezierPath,
  getStraightPath,
  Handle,
  type Node,
  type NodeProps,
  Position,
} from "@xyflow/react";
import { memo } from "react";
import { t } from "../../locales/t.ts";
import { SELECTION } from "../canvas/accent.ts";
import { TEXT_HALO } from "../canvas/text-halo.ts";
import type { SdNode, StateNode, Trigger } from "./graph.ts";

/**
 * The diagram shapes in the usual system dynamics notation (a stock is a box, a flow a valve on a
 * pipe, an auxiliary a circle, a parameter a small diamond-cornered tag) and statechart states as
 * rounded boxes. Every shape has one handle on each side so links leave from the nearest edge.
 */

export type SdFlowNode = Node<{ node: SdNode }, "sd">;
export type StateFlowNode = Node<{ node: StateNode }, "state">;

const KIND_LABEL = {
  stock: () => t("dynamics.kind.stock"),
  flow: () => t("dynamics.kind.flow"),
  aux: () => t("dynamics.kind.aux"),
  parameter: () => t("dynamics.kind.parameter"),
} as const;

function Handles() {
  return (
    <>
      <Handle type="target" position={Position.Left} id="in" />
      <Handle type="source" position={Position.Right} id="out" />
    </>
  );
}

export const SdShape = memo(function SdShape({ data, selected }: NodeProps<SdFlowNode>) {
  const n = data.node;
  return (
    <div
      data-handle={`dynamics:node:${n.name}`}
      data-selected={selected || undefined}
      className={cx(
        "relative flex flex-col items-center justify-center gap-0.5 bg-surface-2 px-2 text-center",
        n.kind === "stock" && "h-14 w-36 rounded-control",
        n.kind === "flow" && "h-10 w-32 rounded-full",
        n.kind === "aux" && "size-20 rounded-full",
        n.kind === "parameter" && "h-10 w-32 rounded-panel",
        selected ? "flow-selected" : "edge-strong",
      )}
    >
      <span className="flex max-w-full items-center gap-1 text-12 font-medium text-fg">
        <span className="sr-only">{KIND_LABEL[n.kind]()}</span>
        {n.kind === "flow" && <Icon name="chevron-right" size={12} />}
        <span className="truncate">{n.name}</span>
        {n.lookup && <Icon name="chart-bars" size={12} />}
      </span>
      <span className="max-w-full truncate font-mono text-11 text-muted-foreground tnum">
        {n.expression}
      </span>
      <Handles />
    </div>
  );
});

export const StateShape = memo(function StateShape({ data, selected }: NodeProps<StateFlowNode>) {
  const n = data.node;
  return (
    <div
      data-handle={`dynamics:state:${n.state}`}
      data-selected={selected || undefined}
      className={cx(
        "relative flex h-12 w-40 items-center justify-center gap-1.5 rounded-panel bg-surface-2 px-3",
        selected ? "flow-selected" : "edge-strong",
      )}
    >
      {n.initial && (
        <span
          className="size-2 shrink-0 rounded-full bg-fg"
          role="img"
          aria-label={t("dynamics.initialState")}
        />
      )}
      <span className="truncate text-12 font-medium text-fg">{n.state}</span>
      {n.internal > 0 && (
        <span className="shrink-0 font-mono text-11 text-muted-foreground tnum">
          {t("dynamics.internal", { count: n.internal })}
        </span>
      )}
      <Handles />
    </div>
  );
});

export type PipeEdgeType = Edge<Record<string, never>, "pipe">;
export type LinkEdgeType = Edge<Record<string, never>, "link">;
export type TransitionEdgeType = Edge<{ trigger: Trigger }, "transition">;

/** Material moving through a flow: a thick straight pipe. */
export const PipeEdge = memo(function PipeEdge(props: EdgeProps<PipeEdgeType>) {
  const [path] = getStraightPath(props);
  return (
    <BaseEdge
      id={props.id}
      path={path}
      interactionWidth={14}
      {...(props.markerEnd ? { markerEnd: props.markerEnd } : {})}
      style={{ strokeWidth: 3, stroke: props.selected ? SELECTION.stroke : "var(--text-muted)" }}
    />
  );
});

/** An equation reading another variable: a thin curved arrow. */
export const LinkEdge = memo(function LinkEdge(props: EdgeProps<LinkEdgeType>) {
  const [path] = getBezierPath(props);
  return (
    <BaseEdge
      id={props.id}
      path={path}
      {...(props.markerEnd ? { markerEnd: props.markerEnd } : {})}
      style={{ strokeWidth: 1, stroke: "var(--text-faint)", strokeDasharray: "3 3" }}
    />
  );
});

function triggerText(trigger: Trigger): string {
  switch (trigger.kind) {
    case "timeout":
      return t("dynamics.trigger.timeoutAfter", { after: trigger.after });
    case "rate":
      return t("dynamics.trigger.rateOf", { rate: trigger.rate });
    case "condition":
      return t("dynamics.trigger.whenCondition");
    case "message":
      return t("dynamics.trigger.onMessage", { message: trigger.message });
  }
}

/**
 * A transition back to a state on the left loops under both states, so it never runs through
 * the state between its ends or lies on top of the forward transition and its label.
 */
function backPath(sx: number, sy: number, tx: number, ty: number): [string, number, number] {
  const drop = Math.max(sy, ty) + 72;
  return [
    `M ${sx} ${sy} C ${sx + 64} ${sy} ${sx + 64} ${drop} ${sx} ${drop} L ${tx} ${drop} C ${tx - 64} ${drop} ${tx - 64} ${ty} ${tx} ${ty}`,
    (sx + tx) / 2,
    drop,
  ];
}

export const TransitionEdge = memo(function TransitionEdge(props: EdgeProps<TransitionEdgeType>) {
  const [path, x, y] =
    props.targetX < props.sourceX
      ? backPath(props.sourceX, props.sourceY, props.targetX, props.targetY)
      : getBezierPath(props);
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        interactionWidth={14}
        {...(props.markerEnd ? { markerEnd: props.markerEnd } : {})}
        style={{
          strokeWidth: 1.5,
          stroke: props.selected ? SELECTION.stroke : "var(--text-muted)",
        }}
      />
      {props.data && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan pointer-events-none absolute font-mono text-11 text-muted-foreground tnum"
            style={{ ...TEXT_HALO, transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
          >
            {triggerText(props.data.trigger)}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});
