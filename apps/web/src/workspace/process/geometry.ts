/**
 * Flowchart geometry: block size, column spacing and the default viewport.
 *
 * One fit policy, on open and for "Fit scene": as much of the diagram as fits without block text
 * (13px) going under the 11px floor; a wider line scrolls sideways. Only a user's own zoom-out
 * goes below that, into the overview.
 */
import { fontSize } from "@torvel/ui";

/** Block label size, in canvas pixels. */
export const NODE_TEXT_PX = fontSize[13].size;

/** A block card: icon and name, plus one live value while running; detail is on hover. */
export const NODE_W = 184;
export const NODE_H = 44;
/** Gap between columns: room for a connector's bend and arrow, no more. */
export const COLUMN_GAP = 36;
/**
 * Gap after a column holding a router: its branch labels ("True 80%", 13px mono) sit at the end
 * of each branch, beside the target's input, and need this much room clear of the cards.
 */
export const ROUTER_LABEL_GAP = 88;
/** Horizontal step between ordinary columns. */
export const COLUMN_STEP = NODE_W + COLUMN_GAP;
/** Vertical step between rows of the auto-laid-out diagram. */
export const ROW_STEP = 76;

/**
 * Below this zoom, block text would render under the 11px floor, so cards switch to the
 * overview: icon and state glyph, no text (the name shows in the hover card, which is drawn at
 * screen size, and a hint says to zoom in). At or above it every card's text is legible.
 */
export const OVERVIEW_BELOW = fontSize[11].size / NODE_TEXT_PX;

/** How far the user can zoom out by hand, into the overview. */
export const USER_MIN_ZOOM = 0.25;

export const FIT = {
  /** A fit never goes below legible text: the diagram scrolls instead. */
  minZoom: OVERVIEW_BELOW,
  /** Never blow a small diagram up past 100%. */
  maxZoom: 1,
  /** Screen pixels between the diagram's left edge and the canvas edge. */
  padding: 24,
  /**
   * Screen pixels above the diagram: clears the run banner and leaves room for a top-row
   * block's detail card above it (the row below usually holds its resource pool).
   */
  paddingTop: 96,
} as const;

export type NodeDetail = "full" | "overview";

export const nodeDetail = (zoom: number): NodeDetail =>
  zoom < OVERVIEW_BELOW ? "overview" : "full";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

/** Bounding box of blocks placed at `positions` (their top-left corners), or null when empty. */
export function blockBounds(positions: readonly { x: number; y: number }[]): Rect | null {
  const [first, ...rest] = positions;
  if (!first) return null;
  let minX = first.x;
  let minY = first.y;
  let maxX = first.x;
  let maxY = first.y;
  for (const p of rest) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { x: minX, y: minY, width: maxX - minX + NODE_W, height: maxY - minY + NODE_H };
}

/**
 * The view on open and after "Fit scene": as much of the diagram as fits at a legible zoom,
 * never above 100%, with the diagram's top-left corner `padding` px from the canvas's top-left
 * (AnyLogic opens editors at the origin, not centred). A wider diagram scrolls sideways.
 */
export function fitViewport(
  bounds: Rect | null,
  canvas: { width: number; height: number },
): Viewport {
  const { minZoom, maxZoom, padding, paddingTop } = FIT;
  if (!bounds) return { x: padding, y: paddingTop, zoom: maxZoom };
  const fits = Math.min(
    Math.max(0, canvas.width - padding * 2) / Math.max(1, bounds.width),
    Math.max(0, canvas.height - paddingTop - padding) / Math.max(1, bounds.height),
  );
  const zoom = Math.min(maxZoom, Math.max(minZoom, fits));
  return { x: padding - bounds.x * zoom, y: paddingTop - bounds.y * zoom, zoom };
}
