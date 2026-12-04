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
  /** The object's top, where the callout's stem ends in a dot; a raised name keeps its stem. */
  anchor: { x: number; y: number };
  w: number;
  h: number;
  /** Placed before every optional label, highest priority first, and always shown. */
  forced: boolean;
  /** Higher places first. Callers rank by tier in steps of `PRIORITY_TIER` (see below). */
  priority: number;
}

export const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const inside = (b: Box, view: { w: number; h: number }) =>
  b.x >= 0 && b.y >= 0 && b.x + b.w <= view.w && b.y + b.h <= view.h;

const grow = (b: Box, pad: number): Box => ({
  x: b.x - pad,
  y: b.y - pad,
  w: b.w + 2 * pad,
  h: b.h + 2 * pad,
});

/** How many rows an optional name may rise on a longer stem before it is left out. */
const LABEL_LIFT_STEPS = 3;
/** Rise per step, screen pixels: one name row plus air enough for SHOW_PAD. */
const LIFT = 22;
/**
 * Hysteresis. A name shown last frame needs `KEEP_PAD` px of air to stay; a hidden one needs
 * `SHOW_PAD` to appear, so a name at the edge of fitting does not blink while the camera orbits.
 * It also outranks equal-tier names it held its spot against, by `STICKY` (less than a tier).
 */
const KEEP_PAD = 1;
const SHOW_PAD = 4;
/** Distance between priority tiers; a caller's within-tier rank (e.g. size) stays below STICKY. */
export const PRIORITY_TIER = 100;
const STICKY = 60;

/** The parts of a callout that cover the screen: the name, its stem down to the dot, the dot. */
function calloutParts(l: ScreenLabel, name: Box): Box[] {
  const stemTop = name.y + name.h;
  return [
    name,
    { x: l.anchor.x - 1, y: stemTop, w: 2, h: Math.max(0, l.anchor.y - stemTop) },
    { x: l.anchor.x - 3, y: l.anchor.y - 3, w: 6, h: 6 },
  ];
}

/** Where `l`'s name sits raised `step` rows. */
export const boxAt = (l: ScreenLabel, step: number): Box => ({
  x: l.at.x - l.w / 2,
  y: l.at.y - l.h - step * LIFT,
  w: l.w,
  h: l.h,
});

/** A shown name: its box, and how many rows it rose (what the next frame holds on to). */
export interface PlacedLabel extends Box {
  lift: number;
}

/**
 * Greedy screen-space placement, the same result for the same input. Forced labels (hovered,
 * selected) go first, then the rest by priority; each takes the first height, from its own up
 * to `LABEL_LIFT_STEPS` rows higher on a longer stem, where its name, stem and dot clear the view
 * edges, the obstacles and every callout placed before it. A name with no such spot is left out;
 * hovering its object names it. `previous` (last frame's result) adds hysteresis: a shown name
 * tries its old row first, needs less air, and outranks a newcomer of the same tier.
 */
export function placeScreenLabels(
  labels: readonly ScreenLabel[],
  obstacles: readonly Box[],
  view: { w: number; h: number },
  previous: ReadonlyMap<string, { readonly lift: number }> = new Map(),
): Map<string, PlacedLabel> {
  const placed = new Map<string, PlacedLabel>();
  const taken: Box[] = [...obstacles];
  const rank = (l: ScreenLabel) => l.priority + (previous.has(l.id) ? STICKY : 0);
  const ordered = labels
    .map((l, i) => ({ l, i }))
    .sort((a, b) => Number(b.l.forced) - Number(a.l.forced) || rank(b.l) - rank(a.l) || a.i - b.i)
    .map(({ l }) => l);
  for (const l of ordered) {
    const at = (step: number) => boxAt(l, step);
    const before = previous.get(l.id);
    const pad = before ? KEEP_PAD : SHOW_PAD;
    const free = (box: Box) => {
      if (!inside(box, view)) return false;
      const [name, ...rest] = calloutParts(l, box) as [Box, ...Box[]];
      const air = grow(name, pad);
      return (
        !taken.some((t) => overlaps(air, t)) &&
        !rest.some((part) => taken.some((t) => overlaps(part, t)))
      );
    };
    const heldStep = before ? before.lift : -1;
    const steps = [heldStep, 0, 1, 2, 3].filter(
      (s, k, all) => s >= 0 && s <= LABEL_LIFT_STEPS && all.indexOf(s) === k,
    );
    const step = steps.find((s) => free(at(s)));
    if (step === undefined && !l.forced) continue;
    const box = at(step ?? 0);
    placed.set(l.id, { ...box, lift: step ?? 0 });
    taken.push(...calloutParts(l, box));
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
