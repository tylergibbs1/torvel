import type { EdgeChange, NodeChange } from "@xyflow/react";
import type { XY } from "../../data/types.ts";

/**
 * What React Flow reports through `onNodesChange` / `onEdgesChange`, read in one place. The
 * flowchart is controlled: the model owns positions and the UI store owns the selection, so
 * React Flow's changes are requests, and a request no case reads is lost. React Flow reports a
 * box selection only through `select` changes; dropping them is how a box once selected
 * nothing. The switch is exhaustive, so a new change kind fails typecheck until it is decided.
 */
export interface FlowChanges {
  /** Live block positions while a drag is in progress. */
  readonly moves: Readonly<Record<string, XY>>;
  /** Element id → selected, in the order React Flow reported them. */
  readonly select: ReadonlyMap<string, boolean>;
}

export function readFlowChanges(changes: Iterable<NodeChange | EdgeChange>): FlowChanges {
  const moves: Record<string, XY> = {};
  const select = new Map<string, boolean>();
  for (const c of changes) {
    switch (c.type) {
      case "position":
        if (c.position) moves[c.id] = c.position;
        break;
      case "select":
        select.set(c.id, c.selected);
        break;
      // Sizes are fixed (geometry.ts), and adding, removing or replacing elements goes through
      // model commands, never through React Flow.
      case "dimensions":
      case "remove":
      case "add":
      case "replace":
      case "update":
      case "data":
        break;
      default:
        return c satisfies never;
    }
  }
  return { moves, select };
}

/** The selection after React Flow's `select` requests: selected ids join, deselected ids leave. */
export function applySelect(
  selection: readonly string[],
  select: ReadonlyMap<string, boolean>,
): readonly string[] {
  if (select.size === 0) return selection;
  const next = new Set(selection);
  for (const [id, on] of select) {
    if (on) next.add(id);
    else next.delete(id);
  }
  return next.size === selection.length && selection.every((id) => next.has(id))
    ? selection
    : [...next];
}
