/**
 * Every use of the violet accent on the canvases (Process, Layout, 3D and their overlays), by
 * role. Violet means "selected", "focused" or "this is what your drag is doing"; it never
 * encodes data or decorates (DESIGN.md). Canvas code takes the accent only from here, and
 * canvas-accent.test.ts fails on any other mention, so a new use has to name its role.
 */

/** The current selection: rings, handles, the selected connector and the selected name. */
export const SELECTION = {
  stroke: "var(--accent)",
  ink: "var(--accent-ink)",
  inkClass: "text-accent-ink",
  fillClass: "bg-accent",
} as const;

/** Direct feedback of the gesture in progress: guides, the selection box, a connection being drawn, a block being placed. */
export const GESTURE = {
  stroke: "var(--accent)",
  fill: "var(--accent-soft)",
} as const;

/** Keyboard focus on canvas chrome (the split-view divider). */
export const FOCUS = {
  fillClass: "focus-visible:bg-accent",
} as const;
