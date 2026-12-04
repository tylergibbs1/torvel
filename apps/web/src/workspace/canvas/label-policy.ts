/**
 * Which object names a spatial canvas (3D, Layout) shows, and where, in screen pixels. The dock's
 * Labels toggle means what it says: on, every name is a candidate at any zoom, the hovered and
 * selected ones first and always shown, the rest wherever they fit without colliding; off, none.
 * The selection's popover is placed beside its object, never over that object's name.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ScreenLabel {
  id: string;
  /** Bottom-centre of the label text, in screen pixels. */
  at: { x: number; y: number };
  w: number;
  h: number;
  /** Hovered or selected: always shown, placed before the rest. */
  forced: boolean;
}

export const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const inside = (b: Box, view: { w: number; h: number }) =>
  b.x >= 0 && b.y >= 0 && b.x + b.w <= view.w && b.y + b.h <= view.h;

/** How many rows an optional name may rise on a longer stem before it is left out. */
export const LABEL_LIFT_STEPS = 3;
/** Rise per step, screen pixels: one name row plus a hairline of air. */
const LIFT = 18;

/**
 * Greedy placement in a fixed order, so the same names show every frame: forced labels first
 * (in order, where asked), then optional ones at the first height, from their own up to
 * `LABEL_LIFT_STEPS` rows higher, that fits in the view without touching an obstacle or a
 * placed label. A name with no such spot is left out; hovering its object names it. Returns
 * each shown label's box (a raised one is above `at`; its stem spans the gap).
 */
export function placeScreenLabels(
  labels: readonly ScreenLabel[],
  obstacles: readonly Box[],
  view: { w: number; h: number },
): Map<string, Box> {
  const placed = new Map<string, Box>();
  const ordered = [...labels.filter((l) => l.forced), ...labels.filter((l) => !l.forced)];
  const free = (box: Box) =>
    inside(box, view) &&
    !obstacles.some((o) => overlaps(box, o)) &&
    ![...placed.values()].some((p) => overlaps(box, p));
  for (const l of ordered) {
    const at = (step: number): Box => ({
      x: l.at.x - l.w / 2,
      y: l.at.y - l.h - step * LIFT,
      w: l.w,
      h: l.h,
    });
    if (l.forced) {
      placed.set(l.id, at(0));
      continue;
    }
    for (let step = 0; step <= LABEL_LIFT_STEPS; step++) {
      const box = at(step);
      if (!free(box)) continue;
      placed.set(l.id, box);
      break;
    }
  }
  return placed;
}

const GAP = 12;

/**
 * The popover's box beside the object at `anchor` and its label: right, else left, below, above,
 * and
 * the first that fits the view and keeps clear of the object's own label. When nothing fits it
 * still avoids the label and is clamped into the view.
 */
export function placePopover(
  anchor: { x: number; y: number },
  size: { w: number; h: number },
  label: Box | null,
  view: { w: number; h: number },
): Box {
  const { w, h } = size;
  const right = Math.max(anchor.x, label ? label.x + label.w : anchor.x);
  const left = Math.min(anchor.x, label ? label.x : anchor.x);
  const candidates: Box[] = [
    { x: right + GAP, y: anchor.y - h / 2, w, h },
    { x: left - GAP - w, y: anchor.y - h / 2, w, h },
    { x: anchor.x - w / 2, y: anchor.y + GAP, w, h },
    { x: anchor.x - w / 2, y: (label?.y ?? anchor.y) - GAP - h, w, h },
  ];
  const clear = (b: Box) => label === null || !overlaps(b, label);
  const fit = candidates.find((b) => inside(b, view) && clear(b));
  if (fit) return fit;
  const clamp = (b: Box): Box => ({
    ...b,
    x: Math.min(Math.max(0, b.x), Math.max(0, view.w - w)),
    y: Math.min(Math.max(0, b.y), Math.max(0, view.h - h)),
  });
  return candidates.map(clamp).find(clear) ?? clamp(candidates[0] as Box);
}
