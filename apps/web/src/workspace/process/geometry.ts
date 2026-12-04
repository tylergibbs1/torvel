/**
 * Flowchart geometry: block size, column spacing and the fitted viewports.
 *
 * Two fits (`FitPolicy`): on open, as much of the diagram as fits with names at full size, and a
 * wider line scrolls sideways; "Fit scene" shows every block, shortening names below the
 * readable zoom (their 11px screen floor is `--adorn-name`, canvas/screen-space.ts).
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
 * Below this zoom, 13px block text would render under the 11px floor, so cards switch to the
 * overview: the name keeps an 11px screen size and is shortened to fit; the hover card has it in
 * full, and a hint says so. At or above it every name is drawn at its full size.
 */
export const OVERVIEW_BELOW = fontSize[11].size / NODE_TEXT_PX;

/** How far the user (or "Fit scene") can zoom out, into the overview. */
export const USER_MIN_ZOOM = 0.25;

/** "open": the view on open, at full-size names. "all": "Fit scene", every block on screen. */
export type FitPolicy = "open" | "all";

const FIT_MIN_ZOOM: Readonly<Record<FitPolicy, number>> = {
  open: OVERVIEW_BELOW,
  all: USER_MIN_ZOOM,
};

export const FIT = {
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
 * A fitted view, never above 100%, with the diagram's top-left corner `padding` px from the
 * canvas's top-left (editors open at the origin, not centred). "open" stops at full-size names
 * and a wider diagram scrolls sideways; "all" fits every block.
 */
export function fitViewport(
  bounds: Rect | null,
  canvas: { width: number; height: number },
  policy: FitPolicy,
): Viewport {
  const { maxZoom, padding, paddingTop } = FIT;
  const minZoom = FIT_MIN_ZOOM[policy];
  if (!bounds) return { x: padding, y: paddingTop, zoom: maxZoom };
  const fits = Math.min(
    Math.max(0, canvas.width - padding * 2) / Math.max(1, bounds.width),
    Math.max(0, canvas.height - paddingTop - padding) / Math.max(1, bounds.height),
  );
  const zoom = Math.min(maxZoom, Math.max(minZoom, fits));
  return { x: padding - bounds.x * zoom, y: paddingTop - bounds.y * zoom, zoom };
}
