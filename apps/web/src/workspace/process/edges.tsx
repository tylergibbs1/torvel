import {
  BaseEdge,
  type Edge,
  EdgeLabelRenderer,
  type EdgeProps,
  getSmoothStepPath,
} from "@xyflow/react";
import { memo, useEffect, useRef } from "react";
import { t } from "../../locales/t.ts";
import { edgeT, onDraw } from "../../state/frame-bus.ts";
import { SELECTION } from "../canvas/accent.ts";
import { TEXT_HALO } from "../canvas/text-halo.ts";

export type FlowEdgeData = { label?: string; bound?: string };
export type FlowEdgeType = Edge<FlowEdgeData, "flow">;
export type UsesEdgeType = Edge<Record<string, never>, "uses">;

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * An orthogonal connector, 1px unless "Colour by: Flow" thickens it. Entity tokens are drawn imperatively from the frame bus on
 * every animation frame so the canvas never re-renders React at animation rate.
 */
export const FlowEdge = memo(function FlowEdge(props: EdgeProps<FlowEdgeType>) {
  const {
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    data,
    selected,
    markerEnd,
  } = props;
  const backwards = targetX < sourceX;
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    borderRadius: 8,
    offset: backwards ? 28 : 16,
  });
  const pathRef = useRef<SVGPathElement>(null);
  const tokensRef = useRef<SVGGElement>(null);

  useEffect(
    () =>
      onDraw(({ onEdge }) => {
        const g = tokensRef.current;
        const p = pathRef.current;
        if (!g || !p) return;
        const mine = onEdge.get(id) ?? [];
        while (g.childElementCount < mine.length) {
          const c = document.createElementNS(SVG_NS, "circle");
          c.setAttribute("r", "3.5");
          g.appendChild(c);
        }
        while (g.childElementCount > mine.length) g.lastChild?.remove();
        if (mine.length === 0) return;
        const len = p.getTotalLength();
        mine.forEach((tok, i) => {
          const pt = p.getPointAtLength(len * edgeT(tok));
          const c = g.children[i] as SVGCircleElement;
          c.setAttribute("cx", pt.x.toFixed(1));
          c.setAttribute("cy", pt.y.toFixed(1));
          c.setAttribute("fill", tok.entity.rework ? "var(--state-blocked)" : "var(--text)");
        });
      }),
    [id],
  );

  return (
    <>
      <path ref={pathRef} d={path} fill="none" stroke="none" />
      <BaseEdge
        id={id}
        path={path}
        {...(markerEnd ? { markerEnd } : {})}
        interactionWidth={14}
        style={{
          // "Colour by: Flow" sets the width (and `--xy-edge-stroke`) on the edge's group.
          strokeWidth: "var(--colour-width, 1px)",
          stroke: selected ? SELECTION.stroke : undefined,
          strokeDasharray: data?.bound ? "4 3" : undefined,
        }}
      />
      <g
        ref={tokensRef}
        className="pointer-events-none"
        stroke="var(--surface-1)"
        strokeWidth={1.5}
      />
      {(data?.label || (selected && data?.bound)) && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan pointer-events-none absolute flex items-center gap-1 px-1 font-mono text-13 text-faint tnum group-data-[detail=overview]/flow:invisible"
            // A router's branch label sits at the end of its branch, beside the target's input,
            // so labels of a fork land on separate rows and never on the router's ports.
            style={{
              ...TEXT_HALO,
              transform: data.label
                ? `translate(-100%, -50%) translate(${targetX - 8}px, ${targetY}px)`
                : `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
          >
            {data.label}
            {selected && data.bound && (
              <span className="text-muted-foreground">{t("edge.along", { path: data.bound })}</span>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

/** Dashed link from a ResourcePool to the Services that seize it. Informational only. */
export const UsesEdge = memo(function UsesEdge(props: EdgeProps<UsesEdgeType>) {
  const [path] = getSmoothStepPath({ ...props, borderRadius: 8 });
  return (
    <BaseEdge
      id={props.id}
      path={path}
      style={{ stroke: "var(--text-faint)", strokeWidth: 1, strokeDasharray: "3 4", opacity: 0.7 }}
    />
  );
});
