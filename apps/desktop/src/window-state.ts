import { z } from "zod";

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Where the window opens: always a rectangle that lies on a connected display. */
export interface WindowPlacement {
  readonly bounds: Rect;
  readonly maximized: boolean;
}

export const DEFAULT_SIZE = { width: 1440, height: 900 } as const;
export const MIN_SIZE = { width: 960, height: 600 } as const;
/** A saved window must show at least this much of itself on one display to be reused there. */
const MIN_VISIBLE = 120;

const Int = z.number().int().min(-100_000).max(100_000);
const SavedPlacement = z
  .object({
    bounds: z.object({
      x: Int,
      y: Int,
      width: z.number().int().positive().max(100_000),
      height: z.number().int().positive().max(100_000),
    }),
    maximized: z.boolean(),
  })
  .strict();

/** The stored file, parsed at the boundary: anything malformed is as good as nothing saved. */
export function parsePlacement(json: string | null): WindowPlacement | null {
  if (json === null) return null;
  try {
    const parsed = SavedPlacement.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const overlap = (a: Rect, b: Rect) => {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? { w, h } : null;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** `size` fitted into `area` (never below the minimum the area allows) and pulled fully onto it. */
function fit(area: Rect, size: { width: number; height: number }, at?: Rect): Rect {
  const width = clamp(size.width, Math.min(MIN_SIZE.width, area.width), area.width);
  const height = clamp(size.height, Math.min(MIN_SIZE.height, area.height), area.height);
  const x = at === undefined ? area.x + Math.round((area.width - width) / 2) : at.x;
  const y = at === undefined ? area.y + Math.round((area.height - height) / 2) : at.y;
  return {
    x: clamp(x, area.x, area.x + area.width - width),
    y: clamp(y, area.y, area.y + area.height - height),
    width,
    height,
  };
}

/**
 * Where to open the window, given what was saved and the displays' work areas now.
 * Saved bounds are reused on the display they overlap most, clamped onto it; if no display
 * shows enough of them (a monitor was unplugged), the window opens at the default size,
 * centred on the primary display. Maximized is kept either way.
 */
export function resolvePlacement(
  saved: WindowPlacement | null,
  workAreas: readonly Rect[],
  primary: Rect,
): WindowPlacement {
  const fallback = fit(primary, DEFAULT_SIZE);
  if (saved === null) return { bounds: fallback, maximized: false };
  let best: { area: Rect; size: number } | null = null;
  for (const area of workAreas) {
    const o = overlap(saved.bounds, area);
    if (o === null || o.w < MIN_VISIBLE || o.h < MIN_VISIBLE) continue;
    if (best === null || o.w * o.h > best.size) best = { area, size: o.w * o.h };
  }
  const bounds = best === null ? fallback : fit(best.area, saved.bounds, saved.bounds);
  return { bounds, maximized: saved.maximized };
}
