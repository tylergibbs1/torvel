import type { LevelId, SpaceMarkup } from "@torvel/contracts";
import type { Draft } from "../../movement/movement-store.ts";
import { addAisle, addArea, addLift, addWall, type SpaceEdit } from "./edit.ts";
import { areaRuleOf, SPACE_TOOL, type SpaceTool } from "./space-store.ts";

/**
 * The space drawing gestures as pure steps: each pointer event gives the next draft and, when
 * a gesture completes, the edit to commit (or two measured points for the floor plan's scale).
 */

type Pt = [number, number];

export interface SpaceStep {
  readonly draft: Draft;
  readonly edit?: SpaceEdit;
  /** The corners of a belt drawn: a new conveyor, made by the caller (it edits the model too). */
  readonly belt?: readonly Pt[];
  /** The corners of track drawn: laid in a rail yard by the caller (it edits the model too). */
  readonly track?: readonly Pt[];
  readonly measured?: { readonly from: Pt; readonly to: Pt };
}

export interface Drawing {
  readonly space: SpaceMarkup;
  readonly level: LevelId | null;
  /** The name a new area takes, by rule. */
  readonly areaName: (rule: NonNullable<ReturnType<typeof areaRuleOf>>) => string;
}

const NONE: Draft = { kind: "none" };
/** Shorter drags than this (metres) are taken as a click and draw nothing. */
const MIN_DRAG = 0.4;

export function press(tool: SpaceTool, draft: Draft, at: Pt, d: Drawing): SpaceStep {
  switch (SPACE_TOOL[tool].gesture) {
    case "polyline":
    case "measure": {
      if (draft.kind !== "polyline")
        return { draft: { kind: "polyline", points: [at], cursor: at } };
      const last = draft.points[draft.points.length - 1];
      if (last && last[0] === at[0] && last[1] === at[1]) return { draft };
      if (SPACE_TOOL[tool].gesture === "measure" && last)
        return { draft: NONE, measured: { from: last, to: at } };
      return { draft: { ...draft, points: [...draft.points, at] } };
    }
    case "box":
      return { draft: { kind: "drag", from: at, to: at } };
    case "point":
      return { draft: NONE, edit: addLift(d.space, d.level, at) };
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

export function release(tool: SpaceTool, draft: Draft, d: Drawing): SpaceStep {
  const rule = areaRuleOf(tool);
  if (draft.kind !== "drag" || !rule) return { draft };
  const { from, to } = draft;
  if (Math.abs(to[0] - from[0]) < MIN_DRAG || Math.abs(to[1] - from[1]) < MIN_DRAG)
    return { draft: NONE };
  return { draft: NONE, edit: addArea(d.space, d.level, rule, rect(from, to), d.areaName(rule)) };
}

/** Ends a polyline (double-click or Enter); fewer than two corners draws nothing. */
export function finish(tool: SpaceTool, draft: Draft, d: Drawing): SpaceStep {
  if (draft.kind !== "polyline" || draft.points.length < 2) return { draft: NONE };
  const points = [...draft.points];
  if (tool === "wall") return { draft: NONE, edit: addWall(d.space, d.level, points) };
  if (tool === "belt") return { draft: NONE, belt: points };
  if (tool === "track") return { draft: NONE, track: points };
  if (tool === "aisle" || tool === "oneWay")
    return { draft: NONE, edit: addAisle(d.space, d.level, points, tool === "oneWay") };
  return { draft: NONE };
}

/** Takes back the last corner of a polyline; the draft ends when none are left. */
export function undoCorner(draft: Draft): Draft {
  if (draft.kind !== "polyline") return NONE;
  const points = draft.points.slice(0, -1);
  return points.length === 0 ? NONE : { ...draft, points };
}
