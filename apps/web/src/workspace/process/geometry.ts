/**
 * Flowchart geometry: block size, column spacing and the default viewport.
 *
 * The fit floor is derived from the type scale: block text (13px) never renders
 * below the 11px floor on screen, so the diagram scrolls instead of shrinking.
 */
import { fontSize } from "@unbuilt/ui";

/** Block label size, in canvas pixels. */
export const NODE_TEXT_PX = fontSize[13].size;

export const NODE_W = 208;
export const NODE_H = 68;
/** Horizontal step between consecutive blocks placed by the app (block width plus a connector). */
export const COLUMN_STEP = 272;

export interface FitOptions {
  minZoom: number;
  maxZoom: number;
  padding: number;
  paddingTop: number;
}

export const FIT: FitOptions = {
  /** Never fit below this zoom: the diagram scrolls instead of shrinking past legibility. */
  minZoom: fontSize[11].size / NODE_TEXT_PX,
  /** Never blow a small diagram up past 100%. */
  maxZoom: 1,
  /** Screen pixels between the diagram's left edge and the canvas edge. */
  padding: 32,
  /** Screen pixels above the diagram: clears the run banner pinned to the top of the canvas. */
  paddingTop: 56,
};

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
 * The default view: as much of the diagram as fits, clamped to [minZoom, maxZoom], with the
 * diagram's top-left corner `padding` px from the canvas's top-left (AnyLogic opens editors
 * at the origin, not centred). A diagram wider than the canvas at the floor scrolls right.
 */
export function fitViewport(
  bounds: Rect | null,
  canvas: { width: number; height: number },
  options: FitOptions = FIT,
): Viewport {
  const { minZoom, maxZoom, padding, paddingTop } = options;
  if (!bounds) return { x: padding, y: paddingTop, zoom: maxZoom };
  const fits = Math.min(
    Math.max(0, canvas.width - padding * 2) / Math.max(1, bounds.width),
    Math.max(0, canvas.height - paddingTop - padding) / Math.max(1, bounds.height),
  );
  const zoom = Math.min(maxZoom, Math.max(minZoom, fits));
  return { x: padding - bounds.x * zoom, y: paddingTop - bounds.y * zoom, zoom };
}
