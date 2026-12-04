/**
 * The Torvel mark: seven 8-unit modules on a 10-unit pitch stacked into a U. The last module (top
 * right) is only outlined: the one not built yet.
 *
 * Drawn on a 32-unit grid with every edge on an even unit, so at 16 px each edge lands on a whole
 * pixel. Two drawings share the grid:
 *  - `modules` (above 20 px): the seven separate modules.
 *  - `small` (20 px and below): the six built modules merged into one U body. At 16 px the 1 px
 *    seams between modules turn the U into a dot grid; merged, the counter reads as the opening.
 *
 * Plain data so the React component and the icon generator (`scripts/gen-brand-assets.ts`) draw
 * from one source.
 */

export const GRID = 32;
/** Largest rendered size (CSS px) that uses the `small` drawing. */
export const SMALL_MAX_PX = 20;

const BLOCK = 8;
const PITCH = 10;
const MARGIN = 2;
/** Corner radius of every module. */
const R = 2;
/** Outer radius of the two bottom corner modules: the bowl of the U. */
const BOWL = 6;
/** Bowl radius of the merged small drawing: a full quarter circle on the 8-unit arm. */
const BOWL_SMALL = 8;
/** Wall of the outlined module: 1 px at 16 px. */
const WALL = 2;

const col = (i: 0 | 1 | 2) => MARGIN + i * PITCH;

interface Corners {
  tl: number;
  tr: number;
  br: number;
  bl: number;
}

function roundedRect(x: number, y: number, w: number, h: number, c: Corners): string {
  const arc = (r: number, ex: number, ey: number) => (r ? `A${r} ${r} 0 0 1 ${ex} ${ey}` : "");
  return [
    `M${x + c.tl} ${y}`,
    `H${x + w - c.tr}`,
    arc(c.tr, x + w, y + c.tr),
    `V${y + h - c.br}`,
    arc(c.br, x + w - c.br, y + h),
    `H${x + c.bl}`,
    arc(c.bl, x, y + h - c.bl),
    `V${y + c.tl}`,
    arc(c.tl, x + c.tl, y),
    "Z",
  ].join("");
}

const block = (x: number, y: number, bl = R, br = R) =>
  roundedRect(x, y, BLOCK, BLOCK, { tl: R, tr: R, br, bl });

/** The outlined module, top right: an outer square minus an inner one (fill-rule evenodd). */
const ring = [
  block(col(2), col(0)),
  roundedRect(col(2) + WALL, col(0) + WALL, BLOCK - 2 * WALL, BLOCK - 2 * WALL, {
    tl: 0,
    tr: 0,
    br: 0,
    bl: 0,
  }),
].join("");

/** Seven separate modules: left arm (3), base centre (1), right arm (2 built + the outline). */
const modulesBuilt = [
  block(col(0), col(0)),
  block(col(0), col(1)),
  block(col(0), col(2), BOWL, R),
  block(col(1), col(2)),
  block(col(2), col(2), R, BOWL),
  block(col(2), col(1)),
].join("");

/** The six built modules merged into one U body; the right arm stops below the outline. */
const smallBuilt = [
  `M${col(0) + R} ${col(0)}`,
  `H${col(0) + BLOCK - R}A${R} ${R} 0 0 1 ${col(0) + BLOCK} ${col(0) + R}`,
  `V${col(2)}H${col(2)}`,
  `V${col(1) + R}A${R} ${R} 0 0 1 ${col(2) + R} ${col(1)}`,
  `H${col(2) + BLOCK - R}A${R} ${R} 0 0 1 ${col(2) + BLOCK} ${col(1) + R}`,
  `V${col(2) + BLOCK - BOWL_SMALL}`,
  `A${BOWL_SMALL} ${BOWL_SMALL} 0 0 1 ${col(2) + BLOCK - BOWL_SMALL} ${col(2) + BLOCK}`,
  `H${col(0) + BOWL_SMALL}`,
  `A${BOWL_SMALL} ${BOWL_SMALL} 0 0 1 ${col(0)} ${col(2) + BLOCK - BOWL_SMALL}`,
  `V${col(0) + R}A${R} ${R} 0 0 1 ${col(0) + R} ${col(0)}Z`,
].join("");

export type MarkDrawing = "modules" | "small";

/** `built` fills with the ink; `torvel` (fill-rule evenodd) takes the accent in the accent tone. */
export const MARK: Record<MarkDrawing, { readonly built: string; readonly open: string }> = {
  modules: { built: modulesBuilt, open: ring },
  small: { built: smallBuilt, open: ring },
};

/** The drawing for a mark rendered `px` CSS pixels tall. */
export const drawingFor = (px: number): MarkDrawing => (px <= SMALL_MAX_PX ? "small" : "modules");

/**
 * The "torvel" wordmark: monoline geometric lowercase with a 3-unit stroke, x-height 12, ascender
 * 17, set on the mark's grid. Rounds (o, r, e) overshoot the x-height and baseline by 0.3 on their
 * centre line radius of 4.25; letters sit about 3 units apart, 2.6 beside a diagonal or a bar.
 * Stroked paths (butt caps, mitred joins), baseline at y = 0.
 */
export const WORDMARK = {
  strokeWidth: 3,
  paths: [
    // t: stem with the bar at the x-height
    "M2.5 -15.5V0M0 -10.5H7.5",
    // o: two half circles joined by a short straight
    "M11.6 -6.55A4.25 4.25 0 0 1 20.1 -6.55V-5.45A4.25 4.25 0 0 1 11.6 -5.45Z",
    // r: stem and a quarter-round shoulder ending flat
    "M26.1 0V-12M26.1 -6.55A4.25 4.25 0 0 1 30.35 -10.8H32.6",
    // v: two diagonals on a short flat base
    "M36.8 -12L40.4 -1.5H42.2L45.8 -12",
    // e: the bar, then round over the top and under, open at the lower right
    "M51.5 -6H60V-6.55A4.25 4.25 0 0 0 51.5 -6.55V-5.45A4.25 4.25 0 0 0 59.23 -3.01",
    // l: a plain ascender stem
    "M66 -17V0",
  ],
  width: 67.5,
} as const;

/** Lockup: the mark, a 9-unit gap, then the wordmark on a baseline at y = 24.5. */
export const LOCKUP = {
  gap: 9,
  baseline: 24.5,
  width: GRID + 9 + WORDMARK.width,
} as const;
