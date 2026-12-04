import type { Movement } from "@torvel/contracts";
import {
  addArea,
  addCounter,
  addRoad,
  addSignal,
  addVehicles,
  addWalkers,
  addWall,
  type Edit,
  type MovementRef,
} from "./edit.ts";
import { roadAt } from "./hit.ts";
import type { Draft } from "./movement-store.ts";
import { areaKindOf, type DrawTool, TOOL } from "./tools.ts";

/**
 * The drawing gestures as pure steps: each pointer event gives the next draft and, when a
 * gesture completes, the edit to commit and what to select. The view only forwards events.
 */

type Pt = [number, number];

export interface Step {
  readonly draft: Draft;
  /** The finished edit, or the reason it could not apply. */
  readonly edit?: Edit;
  readonly select?: MovementRef;
}

const NONE: Draft = { kind: "none" };
/** Shorter drags than this (metres) are taken as a click and draw nothing. */
const MIN_DRAG = 0.4;

/** Snaps to a 0.5 m grid unless `free`. */
export function snap(p: Pt, free: boolean): Pt {
  return free ? p : [Math.round(p[0] * 2) / 2, Math.round(p[1] * 2) / 2];
}

function selecting(edit: Edit & { id?: string }, kind: MovementRef["kind"]): Step {
  return edit.ok && edit.id && kind !== "wall"
    ? { draft: NONE, edit, select: { kind, id: edit.id } }
    : { draft: NONE, edit };
}

export function press(tool: DrawTool, draft: Draft, at: Pt, m: Movement, slop: number): Step {
  switch (TOOL[tool].gesture) {
    case "polyline": {
      if (draft.kind !== "polyline")
        return { draft: { kind: "polyline", points: [at], cursor: at } };
      const last = draft.points[draft.points.length - 1];
      if (last && last[0] === at[0] && last[1] === at[1]) return { draft };
      return { draft: { ...draft, points: [...draft.points, at] } };
    }
    case "box":
    case "segment":
      return { draft: { kind: "drag", from: at, to: at } };
    case "road": {
      const road = roadAt(m, at, slop);
      if (!road) return { draft: NONE, edit: { ok: false, problem: { kind: "noRoad" } } };
      return tool === "signal"
        ? selecting(addSignal(m, road), "signal")
        : selecting(addVehicles(m, road), "road");
    }
  }
}

export function move(draft: Draft, at: Pt): Draft {
  if (draft.kind === "polyline") return { ...draft, cursor: at };
  if (draft.kind === "drag") return { ...draft, to: at };
  return draft;
}

const rect = (a: Pt, b: Pt): Pt[] => {
  const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
  const [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
};

export function release(tool: DrawTool, draft: Draft, m: Movement): Step {
  if (draft.kind !== "drag") return { draft };
  const { from, to } = draft;
  const gesture = TOOL[tool].gesture;
  if (gesture === "box") {
    if (Math.abs(to[0] - from[0]) < MIN_DRAG || Math.abs(to[1] - from[1]) < MIN_DRAG)
      return { draft: NONE };
    const kind = areaKindOf(tool);
    return kind
      ? selecting(addArea(m, kind, rect(from, to)), "area")
      : selecting(addWalkers(m, rect(from, to)), "walkers");
  }
  if (gesture === "segment") {
    if (Math.hypot(to[0] - from[0], to[1] - from[1]) < MIN_DRAG) return { draft: NONE };
    return selecting(addCounter(m, from, to), "counter");
  }
  return { draft };
}

/** Ends a polyline (double-click or Enter); fewer than two corners draws nothing. */
export function finish(tool: DrawTool, draft: Draft, m: Movement): Step {
  if (draft.kind !== "polyline" || draft.points.length < 2) return { draft: NONE };
  const points = [...draft.points];
  if (tool === "road") return selecting(addRoad(m, points), "road");
  const edit = addWall(m, points);
  const walls = edit.ok ? (edit.movement.pedestrians?.walls.length ?? 0) : 0;
  return edit.ok
    ? { draft: NONE, edit, select: { kind: "wall", index: walls - 1 } }
    : { draft: NONE, edit };
}

/** Takes back the last corner of a polyline; the draft ends when none are left. */
export function undoCorner(draft: Draft): Draft {
  if (draft.kind !== "polyline") return NONE;
  const points = draft.points.slice(0, -1);
  return points.length === 0 ? NONE : { ...draft, points };
}
