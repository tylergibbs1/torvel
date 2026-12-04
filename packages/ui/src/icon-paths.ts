/**
 * Torvel's interface icons: one table of path data on a 16-unit grid, drawn for Torvel in the
 * style of the Base UI docs (thin 1 px line, square caps, round joins, sharp corners, small solid
 * indicators). `Icon` renders them; `test/icons.test.ts` lints every entry against the grid.
 *
 * Grid rules: artwork stays inside 1.5…14.5; straight horizontal and vertical strokes sit on
 * half units so they land on whole pixels at 16 px; rectangles have no corner radius; carets,
 * dots and media shapes are filled, everything else is a 1-unit stroke.
 */

import { ICON_NAMES, type IconName } from "@torvel/contracts";

/** One drawing: a stroked path, a filled path and an optional dashed stroke, all optional. */
export interface Glyph {
  readonly stroke?: string;
  readonly fill?: string;
  readonly dash?: string;
}

/** An icon, with an optional simpler drawing for 12 px where detail would close up. */
export interface IconDef extends Glyph {
  readonly small?: Glyph;
}

const circle = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const rect = (x: number, y: number, w: number, h: number) => `M${x} ${y}h${w}v${h}h${-w}z`;
const dot = (cx: number, cy: number, r = 0.75) => circle(cx, cy, r);

/** Square viewfinder corners, shared by the framing icons. */
const CORNERS = "M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3";
/** A window frame, shared by the panel icons. */
const FRAME = rect(1.5, 2.5, 13, 11);
/** A sheet with a folded corner, shared by the file icons. */
const SHEET = "M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3";
const SEARCH_LENS = `${circle(7, 7, 4.5)}M10.5 10.5l3.5 3.5`;

export const ICONS = {
  // Marks and indicators
  check: { stroke: "M2.5 8.5 6 12l7.5-8", small: { stroke: "M2.5 8 6 11.5 13.5 4" } },
  close: { stroke: "M3.5 3.5l9 9M12.5 3.5l-9 9", small: { stroke: "M3 3l10 10M13 3 3 13" } },
  plus: { stroke: "M8 2.5v11M2.5 8h11" },
  minus: { stroke: "M2.5 8h11" },
  "chevron-down": { stroke: "M4 6l4 4 4-4", small: { stroke: "M3 5.5l5 5 5-5" } },
  "chevron-up": { stroke: "M4 10l4-4 4 4", small: { stroke: "M3 10.5l5-5 5 5" } },
  "chevron-left": { stroke: "M10 4 6 8l4 4", small: { stroke: "M10.5 3l-5 5 5 5" } },
  "chevron-right": { stroke: "M6 4l4 4-4 4", small: { stroke: "M5.5 3l5 5-5 5" } },
  "chevrons-left": { stroke: "M8 4 4 8l4 4M12.5 4l-4 4 4 4" },
  "chevrons-right": { stroke: "M8 4l4 4-4 4M3.5 4l4 4-4 4" },
  "caret-down": { fill: "M4.5 6.5h7L8 10.5z" },
  "caret-sort": { fill: "M5 6.5h6L8 3zM5 9.5h6L8 13z" },
  more: { fill: `${dot(3.5, 8, 1.25)}${dot(8, 8, 1.25)}${dot(12.5, 8, 1.25)}` },
  spinner: { stroke: "M8 1.5a6.5 6.5 0 1 1-6.5 6.5" },

  // Status
  info: { stroke: `${circle(8, 8, 6.5)}M8 7v4.5`, fill: dot(8, 4.75) },
  help: {
    stroke: `${circle(8, 8, 6.5)}M6 6.25a2 2 0 1 1 2.75 1.85c-.5.2-.75.6-.75 1.15v.5`,
    fill: dot(8, 11.5),
  },
  alert: { stroke: `${circle(8, 8, 6.5)}M8 4.5v4`, fill: dot(8, 11) },
  warning: { stroke: "M8 2l6.5 11.5h-13zM8 6.5v3.5", fill: dot(8, 11.75) },
  error: { stroke: `${circle(8, 8, 6.5)}M5.5 5.5l5 5M10.5 5.5l-5 5` },
  success: { stroke: `${circle(8, 8, 6.5)}M5 8.25l2 2 4-4.5` },
  none: { stroke: `${circle(8, 8, 6.5)}M3.4 12.6l9.2-9.2` },
  lock: { stroke: `${rect(3.5, 7.5, 9, 7)}M5.5 7.5v-2a2.5 2.5 0 0 1 5 0v2` },
  shield: { stroke: "M8 1.5l5.5 2v4.5c0 3.2-2.4 5.6-5.5 6.5-3.1-.9-5.5-3.3-5.5-6.5v-4.5z" },
  "shield-check": {
    stroke: "M8 1.5l5.5 2v4.5c0 3.2-2.4 5.6-5.5 6.5-3.1-.9-5.5-3.3-5.5-6.5v-4.5zM5.5 8l2 2 3-3.5",
  },

  // Editing
  search: { stroke: SEARCH_LENS },
  "zoom-in": { stroke: `${SEARCH_LENS}M5 7h4M7 5v4` },
  "zoom-out": { stroke: `${SEARCH_LENS}M5 7h4` },
  edit: { stroke: "M10.5 2.5l3 3-8 8h-3v-3zM9 4l3 3" },
  copy: { stroke: `${rect(5.5, 5.5, 8, 8)}M10.5 3.5v-1h-8v8h1` },
  duplicate: { stroke: `${rect(5.5, 5.5, 8, 8)}M10.5 3.5v-1h-8v8h1M9.5 7.5v4M7.5 9.5h4` },
  paste: { stroke: `M5.5 3.5h-2v11h9v-11h-2${rect(5.5, 2.5, 5, 2)}` },
  cut: {
    stroke: `${circle(4.5, 11.5, 2)}${circle(11.5, 11.5, 2)}M5.75 9.95 12 2.5M10.25 9.95 4 2.5`,
  },
  trash: { stroke: "M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.75 10h6.5l.75-10M6.5 7v5M9.5 7v5" },
  undo: { stroke: "M5.5 2.5l-3 3 3 3M2.5 5.5h6.5a4 4 0 0 1 0 8h-3" },
  redo: { stroke: "M10.5 2.5l3 3-3 3M13.5 5.5H7a4 4 0 0 0 0 8h3" },
  "rotate-cw": { stroke: "M13.5 8a5.5 5.5 0 1 1-1.61-3.89M11.9 1.6v2.5H9.4" },
  "rotate-ccw": { stroke: "M2.5 8a5.5 5.5 0 1 0 1.61-3.89M4.1 1.6v2.5h2.5" },
  history: { stroke: "M2.5 8a5.5 5.5 0 1 0 1.61-3.89M4.1 1.6v2.5h2.5M8 5v3l2 1.5" },
  merge: {
    stroke: `${circle(4.5, 3.5, 1.5)}${circle(4.5, 12.5, 1.5)}${circle(11.5, 10, 1.5)}M4.5 5v6M4.5 5c0 3 2.5 5 5.5 5`,
  },
  compare: { stroke: "M2.5 5.5h10M10 3l2.5 2.5L10 8M13.5 10.5h-10M6 8l-2.5 2.5L6 13" },
  diff: { stroke: "M8 2.5v6M5 5.5h6M5 12.5h6" },
  equal: { stroke: "M3.5 5.5h9M3.5 10.5h9" },
  pointer: { stroke: "M3.5 2.5l9 4.5-4 1.5-1.5 4z" },
  "select-area": {
    stroke:
      "M2.5 4.5v-2h2M11.5 2.5h2v2M13.5 11.5v2h-2M4.5 13.5h-2v-2M7 2.5h2M7 13.5h2M2.5 7v2M13.5 7v2",
  },
  snap: {
    stroke: "M3.5 2.5v6a4.5 4.5 0 0 0 9 0v-6h-3v6a1.5 1.5 0 0 1-3 0v-6zM3.5 5.5h3M9.5 5.5h3",
  },
  labels: { stroke: "M2.5 2.5h5.5l6 6-5.5 5.5-6-6z", fill: dot(5.25, 5.25, 1) },
  palette: {
    stroke:
      "M8 1.5a6.5 6.5 0 0 0 0 13c1 0 1.5-.6 1.5-1.4 0-1.2-1-1.6-1-2.6 0-.8.7-1.5 1.5-1.5h2c1.4 0 2.5-1.1 2.5-2.5 0-2.9-2.9-5-6.5-5z",
    fill: `${dot(5, 6)}${dot(8, 4.5)}${dot(11, 6)}${dot(4.5, 9.5)}`,
  },

  // Files and data
  file: { stroke: SHEET },
  "file-plus": { stroke: `${SHEET}M8 7.5v5M5.5 10h5` },
  report: { stroke: `${SHEET}M5.5 8.5h5M5.5 11h5` },
  table: { stroke: `${FRAME}M1.5 6.5h13M1.5 10h13M6 2.5v11` },
  code: { stroke: "M5 4 1.5 8 5 12M11 4l3.5 4-3.5 4" },
  save: { stroke: "M2.5 2.5h8.5l2.5 2.5v8.5h-11zM5 13.5v-4h6v4M5 2.5v3h5v-3" },
  download: { stroke: "M8 2.5v8M4.5 7 8 10.5 11.5 7M2.5 13.5h11" },
  "folder-open": { stroke: "M1.5 13.5v-10h4l1.5 1.5h5.5v2M1.5 13.5h10.5l2.5-6H4z" },
  book: {
    stroke:
      "M8 4c-1.5-1-3.5-1.5-6.5-1.5v10c3 0 5 .5 6.5 1.5 1.5-1 3.5-1.5 6.5-1.5v-10c-3 0-5 .5-6.5 1.5zM8 4v10",
  },
  inbox: { stroke: "M1.5 8.5h4l1 2h3l1-2h4M1.5 8.5l2-6h9l2 6v5h-13z" },
  tree: { stroke: "M2.5 3.5h5M4.5 3.5v9h2M4.5 8h2M8.5 8h5M8.5 12.5h5" },
  layers: { stroke: "M8 2l6 3-6 3-6-3zM2 8l6 3 6-3M2 11l6 3 6-3" },
  parameters: {
    stroke: `M2.5 4.5h1.5M7 4.5h6.5M2.5 11.5h6.5M12 11.5h1.5${circle(5.5, 4.5, 1.5)}${circle(10.5, 11.5, 1.5)}`,
  },

  // Workspace views and panels
  flowchart: { stroke: `${rect(1.5, 2.5, 5, 4)}${rect(9.5, 9.5, 5, 4)}M4 6.5v5.5h5.5` },
  "floor-plan": { stroke: `${FRAME}M6.5 2.5v7h3M12 9.5h2.5` },
  minimap: { stroke: `${FRAME}${rect(8.5, 8.5, 4, 3)}` },
  cube: { stroke: "M8 1.5l5.5 3v7L8 14.5l-5.5-3v-7zM2.5 4.5 8 7.5l5.5-3M8 7.5v7" },
  experiment: {
    stroke:
      "M6 1.5v4.5l-3.75 6.75a1 1 0 0 0 .9 1.5h9.7a1 1 0 0 0 .9-1.5L10 6V1.5M5 1.5h6M4.5 10.5h7",
  },
  "chart-bars": { stroke: "M1.5 14.5h13M4.5 14.5v-6M8 14.5v-11M11.5 14.5v-8" },
  timeline: { stroke: "M2.5 4.5h6M5.5 8.5h8M3.5 12.5h7" },
  gauge: { stroke: "M3.5 12.5a6 6 0 1 1 9 0M8 8.5l3-3" },
  activity: { stroke: "M1.5 8.5h3l2-5 3 9 2-4h3" },
  console: { stroke: `${FRAME}M4.5 6l2 2-2 2M8.5 10.5h3` },
  "panel-left": { stroke: `${FRAME}M5.5 2.5v11` },
  "panel-left-dashed": { stroke: FRAME, dash: "M5.5 3v10" },
  "panel-right": { stroke: `${FRAME}M10.5 2.5v11` },
  "panel-bottom": { stroke: `${FRAME}M1.5 9.5h13` },
  "split-view": { stroke: `${FRAME}M8 2.5v11` },
  window: { stroke: `${FRAME}M1.5 5.5h13` },
  grid: { stroke: `${rect(1.5, 1.5, 13, 13)}M6 1.5v13M10 1.5v13M1.5 6h13M1.5 10h13` },
  theme: { stroke: circle(8, 8, 5.5), fill: "M8 2.5a5.5 5.5 0 0 1 0 11z" },
  keyboard: {
    stroke: `${rect(1.5, 3.5, 13, 9)}M5 9.5h6`,
    fill: `${rect(4, 6, 1, 1)}${rect(6.5, 6, 1, 1)}${rect(9, 6, 1, 1)}${rect(11.5, 6, 1, 1)}`,
  },
  settings: {
    stroke: `${circle(8, 8, 4.5)}${circle(8, 8, 1.5)}M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4`,
  },

  // Camera and framing
  focus: { stroke: `${CORNERS}${circle(8, 8, 2)}` },
  fit: { stroke: CORNERS },
  "frame-selection": { stroke: `${CORNERS}M6.5 6.5l6 2.5-2.5 1-1 2.5z` },
  "top-view": {
    stroke: `${CORNERS}M4 8c1-1.75 2.4-2.5 4-2.5s3 .75 4 2.5c-1 1.75-2.4 2.5-4 2.5S5 9.75 4 8z`,
    fill: dot(8, 8, 1),
  },
  locate: { stroke: `${circle(8, 8, 5)}M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3` },

  // Run and playback
  play: { fill: "M4.5 2.5v11l9-5.5z" },
  pause: { fill: `${rect(4, 2.5, 2.5, 11)}${rect(9.5, 2.5, 2.5, 11)}` },
  stop: { fill: rect(3.5, 3.5, 9, 9) },
  "stop-circle": { stroke: circle(8, 8, 6.5), fill: rect(6, 6, 4, 4) },
  "step-forward": { stroke: "M12.5 2.5v11", fill: "M3 2.5v11l7.5-5.5z" },
  "step-back": { stroke: "M3.5 2.5v11", fill: "M13 2.5v11L5.5 8z" },
  "to-start": { stroke: "M2.5 2.5v11", fill: "M8.5 3v10L3.5 8zM14 3v10L9 8z" },
  rewind: { fill: "M7.5 3v10L1.5 8zM14.5 3v10l-6-5z" },
  "fast-forward": { fill: "M8.5 3v10l6-5zM1.5 3v10l6-5z" },
  live: {
    stroke:
      "M5 5a4.25 4.25 0 0 0 0 6M11 5a4.25 4.25 0 0 1 0 6M3 3a7 7 0 0 0 0 10M13 3a7 7 0 0 1 0 10",
    fill: dot(8, 8, 1.5),
  },
  best: {
    stroke:
      "M4.5 2.5h7v4a3.5 3.5 0 0 1-7 0zM4.5 4h-2c0 2 1 3 2.2 3.3M11.5 4h2c0 2-1 3-2.2 3.3M8 10v3M5.5 13.5h5",
  },
  sparkle: {
    stroke: "M8 1.5c.5 3.5 1.5 5 5 6.5-3.5 1.5-4.5 3-5 6.5-.5-3.5-1.5-5-5-6.5 3.5-1.5 4.5-3 5-6.5z",
  },

  // Agents and connection
  agent: {
    stroke: `${rect(2.5, 5.5, 11, 8)}M8 2.5v3`,
    fill: `${rect(5.5, 8.5, 1, 2)}${rect(9.5, 8.5, 1, 2)}`,
  },
  user: { stroke: `${circle(8, 5.5, 3)}M2.5 14.5c.5-3 2.7-4.5 5.5-4.5s5 1.5 5.5 4.5` },
  key: { stroke: `${circle(5, 11, 2.5)}M6.8 9.2 13.5 2.5M11 5l2 2M9.5 6.5l1.5 1.5` },
  "link-off": {
    stroke: "M6.5 4.5l1-1a3 3 0 0 1 4.2 4.2l-1 1M9.5 11.5l-1 1a3 3 0 0 1-4.2-4.2l1-1M2.5 2.5l11 11",
  },
  plug: { stroke: "M5.5 1.5v4M10.5 1.5v4M3.5 5.5h9v2a4.5 4.5 0 0 1-9 0zM8 12v2.5" },
  network: {
    stroke: `${circle(3.5, 8, 1.5)}${circle(12.5, 3.5, 1.5)}${circle(12.5, 12.5, 1.5)}M5 7.25l6-3M5 8.75l6 3`,
  },

  // Flowchart blocks (one per BlockKind)
  "block-source": { stroke: `${circle(5, 8, 2.5)}M9 8h5.5M12 5.5 14.5 8 12 10.5` },
  "block-sink": { stroke: "M1.5 8h7M6 5.5 8.5 8 6 10.5M11.5 3.5v9M11.5 3.5h3M11.5 12.5h3" },
  "block-queue": { stroke: `${rect(1.5, 5.5, 3, 5)}${rect(6, 5.5, 3, 5)}M11 8h3.5M12.5 6l2 2-2 2` },
  "block-delay": { stroke: `${circle(8, 8, 6)}M8 4.5V8l2.5 1.5` },
  "block-processor": { stroke: `${rect(4.5, 4.5, 7, 7)}${circle(8, 8, 1.5)}M1.5 8h3M11.5 8h3` },
  "block-resource-pool": {
    stroke: `${circle(5.5, 5.5, 1.75)}${circle(10.5, 5.5, 1.75)}M2.5 12.5c0-1.7 1.3-3 3-3s3 1.3 3 3M7.5 12.5c0-1.7 1.3-3 3-3s3 1.3 3 3`,
  },
  "block-router": {
    stroke: "M1.5 8h4L8 4.5h6.5M5.5 8 8 11.5h6.5M12.5 2.5l2 2-2 2M12.5 9.5l2 2-2 2",
  },
  "block-batch": { stroke: `M1.5 4.5 6 7.5M1.5 8H6M1.5 11.5 6 8.5${rect(8.5, 4.5, 6, 7)}` },
  "block-split": { stroke: `${rect(1.5, 4.5, 6, 7)}M9.5 7.5l5-3M9.5 8h5M9.5 8.5l5 3` },
  "block-transport-link": {
    dash: "M4 12.5c3.5 0 3-8.5 8.5-8.5",
    stroke: "M11 2l2 2-2 2",
    fill: dot(3, 12.5, 1.5),
  },
  "block-storage": { stroke: "M2.5 1.5v13M13.5 1.5v13M2.5 5.5h11M2.5 9.5h11M2.5 13.5h11" },
  // A belt round two pulleys carrying a case.
  "block-conveyor": {
    stroke: `${rect(6.5, 3.5, 3, 3)}M3.5 7.5h9M3.5 12.5h9`,
    fill: `${dot(3.5, 10, 1.25)}${dot(12.5, 10, 1.25)}`,
  },
  // A square table turning a case through a right angle.
  "block-transfer": { stroke: `${rect(1.5, 1.5, 13, 13)}M5.5 11.5v-6h5M8.5 3.5l2 2-2 2` },
  // A unit (head and shoulders) taken in from the left, or handed back to the right.
  "block-seize": {
    stroke: `M1.5 8h5M4.5 6l2 2-2 2${circle(11, 5.5, 1.75)}M8 12.5c0-1.7 1.3-3 3-3s3 1.3 3 3`,
  },
  "block-release": {
    stroke: `${circle(5, 5.5, 1.75)}M2 12.5c0-1.7 1.3-3 3-3s3 1.3 3 3M9.5 8h5M12.5 6l2 2-2 2`,
  },
  // Two posts with a bar across the way.
  "block-gate": { stroke: "M3 2.5v11M13 2.5v11M3 6.5h10M3 9.5h10" },
  // Two arrivals meeting, leaving as a pair.
  "block-match": {
    stroke: `${circle(3.5, 4, 1.5)}${circle(3.5, 12, 1.5)}M5 4.5l3.5 3.5L5 11.5M8.5 8h6M12.5 6l2 2-2 2`,
  },
  // Small parts into one larger whole.
  "block-assemble": {
    stroke: `${rect(1.5, 2, 3, 3)}${rect(1.5, 11, 3, 3)}M4.5 3.5l4 3M4.5 12.5l4-3${rect(8.5, 5, 6, 6)}`,
  },
  // One whole back into its parts.
  "block-unbatch": {
    stroke: `${rect(1.5, 5, 6, 6)}M7.5 6.5l4-3M7.5 9.5l4 3${rect(11.5, 2, 3, 3)}${rect(11.5, 11, 3, 3)}`,
  },
  // A tag with a value written on it.
  "block-assign": { stroke: `M1.5 3.5h8l5 4.5-5 4.5h-8z${circle(5, 8, 1.25)}` },
  // A flag planted where the clock starts.
  "block-measure-start": { stroke: "M3.5 14.5v-13M3.5 2.5h9l-2 3 2 3h-9" },
  // A stopwatch read where it stops.
  "block-measure-end": { stroke: `${circle(8, 9, 5.5)}M8 9V6M6 1.5h4M8 1.5v2` },
  // A low vehicle with a mast at the front, and the same vehicle carrying a load away.
  "block-fleet": {
    stroke: `M1.5 11.5v-4h7v4zM8.5 9.5h4l1.5 2M12.5 9.5v-7`,
    fill: `${dot(4, 12.5, 1)}${dot(10.5, 12.5, 1)}`,
  },
  "block-fleet-transport": {
    stroke: `${rect(2.5, 3.5, 5, 4)}M1.5 9.5h9v2h-9zM10.5 5.5h4M12.5 3.5l2 2-2 2`,
    fill: `${dot(3.5, 13, 1)}${dot(8.5, 13, 1)}`,
  },
  // Shelving in bays and levels, a load on one shelf.
  "block-rack": {
    stroke: "M2.5 14.5v-13M13.5 14.5v-13M2.5 5h11M2.5 9h11M2.5 13h11",
    fill: rect(5, 6, 3, 2),
  },
  // A walk up one aisle and down the next, ticking off picks.
  "block-pick-tour": {
    stroke: "M3 14.5V3.5h5v9h5V1.5",
    fill: `${dot(3, 7, 1)}${dot(8, 10, 1)}${dot(13, 5, 1)}`,
  },
  // A bridge across two rails, with a hook hanging from its trolley.
  "block-jib": {
    stroke: "M4.5 14.5v-13M2.5 14.5h4M4.5 2.5h10M4.5 5.5l3-3M12.5 2.5v5M11 7.5h3v2h-3z",
  },
  "block-crane": { stroke: "M1.5 14.5v-12h13v12M1.5 4.5h13M8 4.5v5M6.5 9.5h3v2h-3z" },
  // A cabin in a shaft, with arrows up and down.
  "block-lift": { stroke: `M3.5 1.5v13M12.5 1.5v13${rect(5.5, 6, 5, 5)}M8 4.5V2.5M7 3.5l1-1 1 1` },
  // Fluid: a hopper letting out, a vessel with its level, a flanged run, a bow-tie valve on
  // its stem, two streams joined, a funnel taking in, a sack filled and a sack emptied.
  "block-bulk-supply": { stroke: "M1.5 2.5h7v6l-3.5 3-3.5-3zM8.5 11.5h6M12.5 9.5l2 2-2 2" },
  "block-tank": { stroke: `${rect(3.5, 1.5, 9, 12)}M3.5 8.5h9`, fill: "M4 9h8v4h-8z" },
  "block-pipe": { stroke: "M1.5 5.5h13M1.5 10.5h13M4.5 3.5v9M11.5 3.5v9" },
  "block-valve": { stroke: "M1.5 4.5v7l12-7v7zM7.5 8V2.5M5.5 2.5h4" },
  "block-blender": { stroke: "M1.5 2.5h3l4 5-4 5h-3M8.5 7.5h6M12.5 5.5l2 2-2 2" },
  "block-bulk-drain": { stroke: "M1.5 7.5h5M4.5 5.5l2 2-2 2M7.5 2.5h7l-2 5v6h-2v-6z" },
  "block-filler": { stroke: `M7.5 1.5v4M5.5 3.5l2 2 2-2${rect(2.5, 7.5, 10, 6)}` },
  "block-discharger": { stroke: `${rect(2.5, 2.5, 10, 6)}M7.5 8.5v5M5.5 11.5l2 2 2-2` },
  // Two tracks and a turnout leaving the lower one for the upper.
  "block-rail-yard": { stroke: "M1.5 12.5h13M1.5 5.5h13M4.5 12.5l6-7" },
  // A locomotive on its rail: a long body with a cab window.
  "block-train": {
    stroke: `${rect(1.5, 3.5, 13, 7)}M9.5 5.5h3v2h-3zM1.5 13.5h13`,
    fill: `${dot(4.5, 12)}${dot(11.5, 12)}`,
  },
  // An open wagon, and the way it carries its load.
  "block-rail-transport": {
    stroke: "M1.5 5.5v5h8v-5M1.5 13.5h9M10.5 5.5h4M12.5 3.5l2 2-2 2",
    fill: `${dot(3.5, 12)}${dot(7.5, 12)}`,
  },
  // Movement
  "move-wall": { stroke: "M2.5 13.5v-11h11M2.5 8.5h5" },
  "move-area": { stroke: rect(2.5, 3.5, 11, 9), dash: "M5.5 8h5" },
  "move-exit": { stroke: "M9.5 2.5h-7v11h7M6.5 8h8M12 5.5 14.5 8 12 10.5" },
  "move-wait": { stroke: `${rect(2.5, 2.5, 11, 11)}M8 5v3l2 1.5` },
  "move-service": {
    stroke: "M1.5 10.5h13M10.5 10.5v-6h4",
    fill: `${dot(3, 7.5)}${dot(5.5, 7.5)}${dot(8, 7.5)}`,
  },
  "move-walkers": {
    stroke: `${circle(5, 4, 1.5)}${circle(11, 4, 1.5)}M3 14.5v-4.5h4v4.5M9 14.5v-4.5h4v4.5`,
  },
  "move-counter": { stroke: "M8 1.5v13M3.5 5.5 6 8l-2.5 2.5M12.5 5.5 10 8l2.5 2.5" },
  "move-road": { stroke: "M2.5 14.5l3-13M13.5 14.5l-3-13", dash: "M8 2.5v11" },
  "move-signal": {
    stroke: `${rect(5.5, 1.5, 5, 12)}M8 13.5v1`,
    fill: `${dot(8, 4)}${dot(8, 7.5)}${dot(8, 11)}`,
  },
  "move-vehicles": {
    stroke: `M1.5 11.5v-4l2-3.5h7l3 3.5h1v4zM1.5 7.5h13`,
    fill: `${dot(4.5, 11.5, 1)}${dot(11.5, 11.5, 1)}`,
  },
  "move-density": {
    stroke: rect(1.5, 1.5, 13, 13),
    fill: `${rect(3, 3, 3, 3)}${rect(6.5, 6.5, 3, 3)}${rect(10, 10, 3, 3)}${rect(10, 3, 3, 3)}`,
  },
} as const satisfies Record<IconName, IconDef>;

export { ICON_NAMES, type IconName };
export const isIconName = (s: string): s is IconName => Object.hasOwn(ICONS, s);
