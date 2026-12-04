/**
 * Where the floating overlays of one canvas go, decided together so none covers another. Each
 * overlay kind has a home slot (a corner or an edge centre) and a priority; overlays are placed
 * in priority order, each starting at its slot and stepping clear of everything placed before
 * it: bottom overlays climb above what they meet below, top overlays drop below what they meet
 * above. An overlay that may scroll (`minH`) shrinks instead of overlapping; one that cannot
 * fit at all is left out (null) rather than drawn over another.
 */

export type OverlayId =
  | "dock"
  | "tool-hint"
  | "hover-pill"
  | "snap-chip"
  | "snapshot"
  | "travel"
  | "legend"
  | "state-legend"
  | "minimap"
  | "scale-bar"
  | "hud"
  | "empty"
  | "credits"
  | "draw-hint"
  | "playback"
  | "agents"
  | "levels";

export type OverlayCanvas = "process" | "plan" | "scene" | "split";

export type Slot =
  | "top-left"
  | "top-centre"
  | "top-right"
  | "centre"
  | "bottom-left"
  | "bottom-centre"
  | "bottom-right";

interface SlotRule {
  readonly slot: Slot;
  /** Lower goes first and keeps its home spot. */
  readonly priority: number;
  /** Shrinks (and scrolls) down to this height rather than overlap. */
  readonly minH?: number;
  /**
   * `controls`: a card of controls, which takes the clicks over it from the canvas below.
   * `through`: clicks reach the canvas unless the overlay's own content takes them (a dock that
   * fades out must stop taking them while hidden).
   */
  readonly pointer: "controls" | "through";
}

const RULES: Readonly<Record<OverlayId, SlotRule>> = {
  dock: { slot: "bottom-centre", priority: 0, pointer: "through" },
  "tool-hint": { slot: "bottom-centre", priority: 1, pointer: "through" },
  "hover-pill": { slot: "bottom-centre", priority: 2, pointer: "through" },
  "snap-chip": { slot: "top-centre", priority: 3, pointer: "through" },
  snapshot: { slot: "top-centre", priority: 4, pointer: "through" },
  travel: { slot: "top-centre", priority: 5, pointer: "through" },
  legend: { slot: "top-right", priority: 6, pointer: "through" },
  "state-legend": { slot: "top-right", priority: 6.5, pointer: "through" },
  minimap: { slot: "bottom-right", priority: 7, pointer: "through" },
  "scale-bar": { slot: "bottom-left", priority: 8, pointer: "through" },
  empty: { slot: "centre", priority: 9, pointer: "controls" },
  hud: { slot: "bottom-left", priority: 10, minH: 120, pointer: "controls" },
  credits: { slot: "bottom-right", priority: 11, pointer: "through" },
  "draw-hint": { slot: "bottom-centre", priority: 1.5, pointer: "through" },
  playback: { slot: "top-right", priority: 5.5, pointer: "controls" },
  agents: { slot: "top-right", priority: 5.6, pointer: "controls" },
  levels: { slot: "top-left", priority: 5.7, pointer: "controls" },
};

/** Whether an overlay takes the clicks over it instead of passing them to the canvas. */
export const takesPointer = (id: OverlayId): boolean => RULES[id].pointer === "controls";

/** The flowchart keeps its legend off the top row of blocks. */
export function slotRule(canvas: OverlayCanvas, id: OverlayId): SlotRule {
  const rule = RULES[id];
  return canvas === "process" && id === "legend" ? { ...rule, slot: "bottom-left" } : rule;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/** Plan rulers: an 18px band on top and a 28px band on the left (LayoutView `Rulers`). */
export const RULER_INSETS: Insets = { top: 18, right: 0, bottom: 0, left: 28 };

/** Distance from the canvas edge, and between overlays. */
export const OVERLAY_MARGIN = 12;
export const OVERLAY_GAP = 8;

export interface OverlayRequest {
  readonly id: OverlayId;
  /** Natural size in screen pixels. */
  readonly w: number;
  readonly h: number;
}

const touches = (a: Rect, b: Rect, gap: number) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

export const intersects = (a: Rect, b: Rect) => touches(a, b, 0);

/**
 * Places `requests` in a `view` of the given size. `obstacles` are rects already taken (an
 * enclosing stage's dock and legend in split view). Zero-size requests take no room.
 */
export function placeOverlays(
  canvas: OverlayCanvas,
  view: { readonly w: number; readonly h: number },
  requests: readonly OverlayRequest[],
  insets: Insets = NO_INSETS,
  obstacles: readonly Rect[] = [],
): Map<OverlayId, Rect | null> {
  const out = new Map<OverlayId, Rect | null>();
  const placed: Rect[] = [...obstacles];
  const left = insets.left + OVERLAY_MARGIN;
  const right = view.w - insets.right - OVERLAY_MARGIN;
  const top = insets.top + OVERLAY_MARGIN;
  const bottom = view.h - insets.bottom - OVERLAY_MARGIN;
  const ordered = [...requests].sort(
    (a, b) => slotRule(canvas, a.id).priority - slotRule(canvas, b.id).priority,
  );
  for (const r of ordered) {
    if (r.w <= 0 || r.h <= 0) continue;
    const rule = slotRule(canvas, r.id);
    const w = Math.min(r.w, Math.max(0, right - left));
    const x = rule.slot.endsWith("left")
      ? left
      : rule.slot.endsWith("right")
        ? right - w
        : Math.max(left, (view.w - w) / 2);
    const rect = rule.slot.startsWith("bottom")
      ? climb(x, w, r.h, bottom, top, rule.minH, placed)
      : rule.slot === "centre"
        ? fitCentre(x, w, r.h, top, bottom, placed)
        : drop(x, w, r.h, top, bottom, rule.minH, placed);
    out.set(r.id, rect);
    if (rect) placed.push(rect);
  }
  return out;
}

/** From the bottom edge upward: above whatever is below, shrinking under whatever is above. */
function climb(
  x: number,
  w: number,
  h0: number,
  bottom: number,
  top: number,
  minH: number | undefined,
  placed: readonly Rect[],
): Rect | null {
  let b = bottom;
  let h = h0;
  for (let i = 0; i <= placed.length * 2 + 1; i++) {
    let rect: Rect = { x, y: b - h, w, h };
    if (rect.y < top) {
      if (minH === undefined || b - top < minH) return null;
      h = b - top;
      rect = { x, y: top, w, h };
    }
    const hit = placed.find((p) => touches(rect, p, OVERLAY_GAP));
    if (!hit) return rect;
    // A hit whose bottom reaches our lower half sits below or level with us: climb over it.
    if (hit.y + hit.h >= rect.y + rect.h / 2) b = hit.y - OVERLAY_GAP;
    else {
      const ceiling = hit.y + hit.h + OVERLAY_GAP;
      if (minH === undefined || b - ceiling < minH) return null;
      h = b - ceiling;
    }
  }
  return null;
}

/** From the top edge downward: below whatever is above, shrinking over whatever is below. */
function drop(
  x: number,
  w: number,
  h0: number,
  top: number,
  bottom: number,
  minH: number | undefined,
  placed: readonly Rect[],
): Rect | null {
  let t = top;
  let h = h0;
  for (let i = 0; i <= placed.length * 2 + 1; i++) {
    let rect: Rect = { x, y: t, w, h };
    if (t + h > bottom) {
      if (minH === undefined || bottom - t < minH) return null;
      h = bottom - t;
      rect = { x, y: t, w, h };
    }
    const hit = placed.find((p) => touches(rect, p, OVERLAY_GAP));
    if (!hit) return rect;
    // A hit whose top reaches our upper half sits above or level with us: drop below it.
    if (hit.y <= rect.y + rect.h / 2) t = hit.y + hit.h + OVERLAY_GAP;
    else {
      const floor = hit.y - OVERLAY_GAP;
      if (minH === undefined || floor - t < minH) return null;
      h = floor - t;
    }
  }
  return null;
}

/** Centred in the view, or nudged up clear of the bottom overlays. */
function fitCentre(
  x: number,
  w: number,
  h: number,
  top: number,
  bottom: number,
  placed: readonly Rect[],
): Rect | null {
  const centred = Math.max(top, (top + bottom - h) / 2);
  const below = placed.filter((p) => p.x < x + w && x < p.x + p.w && p.y >= centred);
  const limit = Math.min(bottom, ...below.map((p) => p.y - OVERLAY_GAP));
  const y = Math.max(top, Math.min(centred, limit - h));
  const rect = { x, y, w, h };
  return placed.some((p) => touches(rect, p, OVERLAY_GAP)) ? null : rect;
}
