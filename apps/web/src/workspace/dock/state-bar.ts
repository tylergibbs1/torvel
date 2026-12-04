import type { BlockState } from "../../data/types.ts";

/** The states a service-state bar draws, left to right; the rest of the time is the bare track. */
export const BAR_STATES = ["busy", "blocked", "starved", "down"] as const;
export type BarState = (typeof BAR_STATES)[number];

/** One drawn segment, in whole pixels from the bar's left edge. */
export interface Segment {
  readonly state: BarState;
  readonly x: number;
  readonly width: number;
}

/** Each drawn state's share of the block's observed time (0–1). */
export function stateShares(
  stateTime: Readonly<Record<BlockState, number>>,
): Record<BarState, number> {
  const total = Object.values(stateTime).reduce((s, v) => s + v, 0);
  const share = (s: BarState) => (total > 0 ? stateTime[s] / total : 0);
  return {
    busy: share("busy"),
    blocked: share("blocked"),
    starved: share("starved"),
    down: share("down"),
  };
}

/**
 * Lays the shares out as one gapless bar of `width` pixels. Widths are whole pixels (crisp edges),
 * rounded by largest remainder, and every state with any time gets at least 1 px, so no state can
 * vanish at any width.
 */
export function stateBarLayout(
  shares: Readonly<Record<BarState, number>>,
  width: number,
): Segment[] {
  const px = Math.max(0, Math.floor(width));
  const present = BAR_STATES.filter((s) => shares[s] > 0);
  const raw = present.map((s) => shares[s] * px);
  const total = Math.min(px, Math.round(raw.reduce((a, b) => a + b, 0)));
  const widths = raw.map((r) => Math.max(1, Math.floor(r)));
  let used = widths.reduce((a, b) => a + b, 0);
  // Hand out what rounding down left, largest remainder first.
  const order = raw.map((r, i) => ({ i, rem: r - Math.floor(r) })).sort((a, b) => b.rem - a.rem);
  for (const { i } of order) {
    if (used >= total) break;
    widths[i] = (widths[i] ?? 0) + 1;
    used++;
  }
  // The 1 px floors can overshoot a very narrow bar: take it back from the widest.
  while (used > Math.max(total, present.length) && used > px) {
    const widest = widths.indexOf(Math.max(...widths));
    widths[widest] = (widths[widest] ?? 1) - 1;
    used--;
  }
  let x = 0;
  return present.map((state, i) => {
    const w = widths[i] ?? 0;
    const seg = { state, x, width: w };
    x += w;
    return seg;
  });
}

/**
 * The service row's fixed parts in pixels, matching the classes in RunCells: a name that may
 * shrink to `nameMinPx`, the bar, and a busy % wide enough for "100%".
 */
export const SERVICE_ROW = {
  nameMinPx: 56,
  barPx: 64,
  pctPx: 40,
  gapPx: 8,
  cellPadPx: 32,
} as const;

/** The narrowest column a service row fits in without clipping. */
export const serviceRowMinWidth = (): number =>
  SERVICE_ROW.cellPadPx +
  SERVICE_ROW.nameMinPx +
  SERVICE_ROW.barPx +
  SERVICE_ROW.pctPx +
  2 * SERVICE_ROW.gapPx;
