import type { BlockState } from "@torvel/ui";
import type { Edge } from "@xyflow/react";
import { holdersUsedBy, type ModelDocument } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { blockName, connectionName } from "../canvas/accessible-names.ts";
import type { Interaction } from "../canvas/interaction-state.ts";
import { overlayPolicy } from "../canvas/overlay-policy.ts";
import type { BlockFlowNode } from "./BlockNode.tsx";
import type { FlowEdgeType, UsesEdgeType } from "./edges.tsx";
import { NODE_H, NODE_W } from "./geometry.ts";

/** Above every resting block, including React Flow's own lift for selected ones (1000). */
const DRAGGED_Z = 2000;

/**
 * The flowchart's blocks as React Flow nodes. Each is a toggle button (`aria-pressed` for
 * selection): `button` is an interactive role, so Chromium exposes a press action and
 * agent-desktop allocates it a ref, which `group` (React Flow's default) and `treeitem` outside
 * a real tree would not. Dragged blocks draw above all others.
 */
export function flowNodes(
  doc: ModelDocument,
  selected: ReadonlySet<string>,
  states: ReadonlyMap<string, BlockState>,
  dragged: readonly string[],
): BlockFlowNode[] {
  const lifted = new Set(dragged);
  return doc.order.flatMap((id) => {
    const block = doc.blocks[id];
    const pos = doc.diagram[id];
    if (!block || !pos) return [];
    const isSelected = selected.has(id);
    return [
      {
        id,
        type: "block" as const,
        position: pos,
        data: { block },
        selected: isSelected,
        width: NODE_W,
        height: NODE_H,
        measured: { width: NODE_W, height: NODE_H },
        ...(lifted.has(id) ? { zIndex: DRAGGED_Z } : {}),
        ariaRole: "button" as const,
        ariaLabel: blockName(block, states.get(id)),
        domAttributes: {
          "aria-pressed": isSelected,
          "aria-roledescription": t("a11y.blockRole"),
        },
      },
    ];
  });
}

/** Flow connectors and the dashed "uses resource" links, named by block names. */
export function flowEdges(doc: ModelDocument, selected: ReadonlySet<string>): Edge[] {
  const flow: FlowEdgeType[] = doc.connections.map((c) => {
    const from = doc.blocks[c.from];
    const bound = c.path ? doc.layout.paths.find((p) => p.id === c.path) : undefined;
    // The router's branch and its share on the connector itself, clear of the card's ports.
    const label =
      from?.kind === "router" && from.condition !== null
        ? c.fromPort === "outT"
          ? t("node.true")
          : t("node.false")
        : from?.kind === "router"
          ? t("edge.branch", {
              port: c.fromPort === "outT" ? t("node.true") : t("node.false"),
              n: Math.round(
                (c.fromPort === "outT" ? from.probabilityTrue : 1 - from.probabilityTrue) * 100,
              ),
            })
          : c.fromPort === "outTimeout"
            ? t("edge.timedOut")
            : undefined;
    return {
      id: c.id,
      type: "flow",
      source: c.from,
      sourceHandle: c.fromPort,
      target: c.to,
      targetHandle: "in",
      selected: selected.has(c.id),
      ariaLabel: connectionName(doc, c),
      data: { ...(label ? { label } : {}), ...(bound ? { bound: bound.name } : {}) },
    };
  });
  const uses: UsesEdgeType[] = doc.order.flatMap((id) => {
    const b = doc.blocks[id];
    if (b === undefined) return [];
    return holdersUsedBy(b).flatMap((holder) => {
      const pool = doc.blocks[holder];
      if (!pool) return [];
      return [
        {
          id: `uses:${holder}:${id}`,
          type: "uses" as const,
          source: holder,
          sourceHandle: "res",
          target: id,
          targetHandle: "res",
          selectable: false,
          focusable: false,
          deletable: false,
          ariaLabel: t("a11y.uses", { pool: pool.name, service: b.name }),
          data: {},
        },
      ];
    });
  });
  return [...flow, ...uses];
}

/** The hover detail card of an unselected block, only while nothing is being dragged or drawn. */
export function detailCardShown(
  card: { readonly hovered: boolean; readonly selected: boolean; readonly renaming: boolean },
  interaction: Interaction,
): boolean {
  if (card.renaming || overlayPolicy(interaction).popover !== "shown") return false;
  // A selected block is in Properties already (selecting opens it); the card is for a glance.
  return card.hovered && !card.selected;
}
