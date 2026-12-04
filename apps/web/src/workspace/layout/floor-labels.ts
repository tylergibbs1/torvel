import { pathPoints, pointAlong, polylineLength } from "../../data/geometry.ts";
import type { Footprint, ModelDocument } from "../../data/types.ts";
import { fmt } from "../../lib/format.ts";
import { overlaps } from "../canvas/label-policy.ts";
import { ADORNMENT } from "../canvas/screen-space.ts";
import { footprintBounds, type PlanView } from "../three/framing.ts";
import { cornerAt, knobAt } from "./handles.ts";
import {
  type Box,
  estimateWidth,
  type LabelRequest,
  type Obstacle,
  type PlacedLabel,
  placeLabels,
} from "./labels.ts";

export interface FloorLabelInput {
  readonly doc: ModelDocument;
  readonly v: PlanView;
  readonly size: { readonly w: number; readonly h: number };
  readonly selected: ReadonlySet<string>;
  readonly hovered: string | null;
  /** The dock's Labels toggle. On: every name that fits without covering anything is shown. */
  readonly labelsOn: boolean;
  /** The footprint whose resize handles and rotation knob are drawn; no label covers them. */
  readonly handled: Footprint | null;
}

export interface FloorLabelPlan {
  readonly areas: readonly { readonly id: string; readonly text: string; readonly box: Box }[];
  readonly labels: readonly PlacedLabel[];
}

const NONE: FloorLabelPlan = { areas: [], labels: [] };

/**
 * Every name on the floor, placed together so nothing covers a label: blocks are named outside
 * their footprint, paths at their midpoint, areas in their corner. With Labels on, the hovered
 * and selected blocks are always named and every other name shows wherever it fits without
 * covering a footprint, a handle or another name, at any zoom. With Labels off, nothing.
 */
export function planFloorLabels(input: FloorLabelInput): FloorLabelPlan {
  const { doc, v, size, selected, hovered, labelsOn, handled } = input;
  if (!labelsOn) return NONE;
  const layout = doc.layout;
  const sx = (x: number) => v.tx + x * v.s;
  const sy = (y: number) => v.ty + y * v.s;

  const footprints: Obstacle[] = doc.order.flatMap((id) => {
    const b = footprintBounds(layout.footprints, [id]);
    if (!b || !doc.blocks[id]) return [];
    const box = {
      x: sx(b.minX),
      y: sy(b.minY),
      w: (b.maxX - b.minX) * v.s,
      h: (b.maxY - b.minY) * v.s,
    };
    return [{ id, box }];
  });
  const handles = handled ? handleObstacles(handled, v) : [];
  const areas = layout.areas
    .map((a) => ({
      id: a.id,
      text: a.name,
      box: { x: sx(a.x) + 6, y: sy(a.y) + 3, w: estimateWidth(a.name), h: 14 },
    }))
    .filter((a) => ![...footprints, ...handles].some((f) => overlaps(a.box, f.box)));

  const forced = (id: string) => selected.has(id) || hovered === id;
  const blockRequest = (f: Obstacle): LabelRequest => ({
    id: f.id,
    text: doc.blocks[f.id]?.name ?? f.id,
    anchor: f.box,
    optional: !forced(f.id),
  });
  const requests: LabelRequest[] = [
    ...footprints.filter((f) => forced(f.id)).map(blockRequest),
    ...footprints.filter((f) => !forced(f.id)).map(blockRequest),
    ...layout.paths.map((p) => {
      const pts = pathPoints(layout, p);
      const mid = pointAlong(pts, 0.5);
      const thick = p.via.length === 0 ? Math.max(6, v.s * 0.7) : 2;
      return {
        id: `path:${p.id}`,
        text: `${p.name} · ${fmt(polylineLength(pts), 1)} m`,
        anchor: { x: sx(mid.x) - 12, y: sy(mid.y) - thick / 2, w: 24, h: thick },
        optional: true,
      };
    }),
  ];
  // Optional names that would be cut off at the canvas edge are left out, like colliding ones.
  const onScreen = (b: Box) => b.x >= 0 && b.y >= 0 && b.x + b.w <= size.w && b.y + b.h <= size.h;
  const labels = placeLabels(
    requests,
    [...footprints, ...handles],
    areas.map((a) => a.box),
  ).filter((l) => forced(l.id) || onScreen(l.box));
  return { areas, labels };
}

/**
 * Screen boxes of a footprint's handles (FootprintHandles): the outline ring with its handles,
 * and the rotation knob with its stem. Their id is not the block's, so even its own name keeps
 * clear of them.
 */
export function handleObstacles(fp: Footprint, v: PlanView): Obstacle[] {
  const b = footprintBounds({ handled: fp }, ["handled"]);
  if (!b) return [];
  const reach = ADORNMENT.outlinePad + ADORNMENT.handle / 2;
  const ring = {
    x: v.tx + b.minX * v.s - reach,
    y: v.ty + b.minY * v.s - reach,
    w: (b.maxX - b.minX) * v.s + 2 * reach,
    h: (b.maxY - b.minY) * v.s + 2 * reach,
  };
  const edge = cornerAt(fp, "n");
  const knob = knobAt(fp, v.s);
  const r = ADORNMENT.handle / 2 + 1;
  const ex = v.tx + edge.x * v.s;
  const ey = v.ty + edge.y * v.s;
  const kx = v.tx + knob.x * v.s;
  const ky = v.ty + knob.y * v.s;
  const stem = {
    x: Math.min(ex, kx) - r,
    y: Math.min(ey, ky) - r,
    w: Math.abs(kx - ex) + 2 * r,
    h: Math.abs(ky - ey) + 2 * r,
  };
  return [
    { id: "handles:ring", box: ring },
    { id: "handles:knob", box: stem },
  ];
}
