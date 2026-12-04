import { HISTORY_STATES, type ObjectState } from "@torvel/contracts";
import { type BlockState, type ColorToken, cssVar, STATE_SHAPE, STATE_TOKEN } from "@torvel/ui";
import { type Raster, runsOf } from "./raster.ts";
import type { KpiTrack, PlacedTrack, TrackLayout } from "./tracks.ts";

/**
 * Canvas drawing for the run timeline. Colours come only from tokens (read once per theme), and
 * no state is told by colour alone (DESIGN.md): each has its own mark in the lane, matching its
 * StatusDot shape family, and the glyph itself where a run is wide enough to hold it.
 *   busy      solid bar                      ● disc
 *   idle      thin centre line               ○ ring
 *   blocked   solid bar, diagonal hatch      ■ square
 *   starved   outlined bar, light fill       ▽ hollow triangle
 *   down      solid bar, cross hatch         ✕ cross
 *   off shift low centred bar                ▬ bar
 */

/** The engine's history states as the UI names them (waiting for a resource reads as starved). */
export const HISTORY_UI_STATE: Readonly<Record<ObjectState, BlockState>> = {
  busy: "busy",
  blocked: "blocked",
  starved: "starved",
  waitingResource: "starved",
  down: "down",
  offShift: "offShift",
  idle: "idle",
  setup: "setup",
};

export const uiStateOf = (code: number): BlockState =>
  HISTORY_UI_STATE[HISTORY_STATES[code] ?? "idle"];

export interface Palette {
  readonly state: Readonly<Record<BlockState, string>>;
  readonly text: string;
  readonly muted: string;
  readonly faint: string;
  readonly line: string;
  readonly gridMajor: string;
  readonly gridMinor: string;
  readonly bg: string;
  /** The playhead: the foreground, never the accent (violet is never progress, DESIGN.md). */
  readonly playhead: string;
  /** Selected lanes; the only violet the lanes use. */
  readonly accentSoft: string;
  readonly hover: string;
}

/** Reads the palette from the live tokens; call again after a theme change. */
export function readPalette(read: (token: ColorToken) => string = cssVar): Palette {
  const state = Object.fromEntries(
    (Object.keys(STATE_TOKEN) as BlockState[]).map((s) => [s, read(STATE_TOKEN[s])]),
  ) as Record<BlockState, string>;
  return {
    state,
    text: read("text"),
    muted: read("text-muted"),
    faint: read("text-faint"),
    line: read("line"),
    gridMajor: read("grid-major"),
    gridMinor: read("grid-minor"),
    bg: read("bg"),
    playhead: read("text"),
    accentSoft: read("accent-soft"),
    hover: read("hover"),
  };
}

/** Hatch tiles knocked out of a solid bar in the background colour (blocked, down). */
export interface Hatches {
  readonly diagonal: CanvasPattern | null;
  readonly cross: CanvasPattern | null;
}

function tile(ctx: CanvasRenderingContext2D, ink: string, cross: boolean, dpr: number) {
  const size = Math.round(6 * dpr);
  const doc = ctx.canvas.ownerDocument;
  const c = doc.createElement("canvas");
  c.width = size;
  c.height = size;
  const t = c.getContext("2d");
  if (!t) return null;
  t.strokeStyle = ink;
  t.lineWidth = 1.25 * dpr;
  t.beginPath();
  t.moveTo(0, size);
  t.lineTo(size, 0);
  t.moveTo(-size / 2, size / 2);
  t.lineTo(size / 2, -size / 2);
  t.moveTo(size / 2, size * 1.5);
  t.lineTo(size * 1.5, size / 2);
  if (cross) {
    t.moveTo(0, 0);
    t.lineTo(size, size);
  }
  t.stroke();
  return ctx.createPattern(c, "repeat");
}

export function makeHatches(ctx: CanvasRenderingContext2D, p: Palette, dpr: number): Hatches {
  return { diagonal: tile(ctx, p.bg, false, dpr), cross: tile(ctx, p.bg, true, dpr) };
}

/* ---------------- glyphs ---------------- */

/** The StatusDot glyph for `state`, `size` px, centred on (x, y). */
export function drawGlyph(
  ctx: CanvasRenderingContext2D,
  state: BlockState,
  x: number,
  y: number,
  size: number,
  ink: string,
): void {
  const s = size / 10;
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(s, s);
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.beginPath();
  switch (STATE_SHAPE[state]) {
    case "disc":
      ctx.arc(5, 5, 4, 0, Math.PI * 2);
      ctx.fill();
      break;
    case "ring":
      ctx.lineWidth = 1.5;
      ctx.arc(5, 5, 3.25, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case "square":
      ctx.rect(1.5, 1.5, 7, 7);
      ctx.fill();
      break;
    case "triangle":
      ctx.lineWidth = 1.5;
      ctx.lineJoin = "round";
      ctx.moveTo(1.5, 2.25);
      ctx.lineTo(8.5, 2.25);
      ctx.lineTo(5, 8.25);
      ctx.closePath();
      ctx.stroke();
      break;
    case "cross":
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      ctx.moveTo(2, 2);
      ctx.lineTo(8, 8);
      ctx.moveTo(8, 2);
      ctx.lineTo(2, 8);
      ctx.stroke();
      break;
    case "diamond":
      ctx.moveTo(5, 0.75);
      ctx.lineTo(9.25, 5);
      ctx.lineTo(5, 9.25);
      ctx.lineTo(0.75, 5);
      ctx.closePath();
      ctx.fill();
      break;
    case "bar":
      ctx.rect(1, 3.75, 8, 2.5);
      ctx.fill();
      break;
  }
  ctx.restore();
}

/* ---------------- lanes ---------------- */

/** How a state's mark sits in a lane of height `h` (px from the lane top, and its height). */
function markBox(state: BlockState, h: number): { y: number; h: number } {
  const pad = 3;
  switch (state) {
    case "idle":
      return { y: Math.round(h / 2) - 1, h: 2 };
    case "offShift":
      return { y: Math.round(h / 2) - 2, h: 4 };
    default:
      return { y: pad, h: h - 2 * pad };
  }
}

/** Runs narrower than this get no glyph. */
const GLYPH_MIN_PX = 18;

/**
 * Marks of every visible state lane, batched by state: one path per state, filled once, so a
 * frame sets each colour once however many runs there are (setting fillStyle per rectangle
 * cost more than the rectangles).
 */
class StateBatch {
  private readonly paths = new Map<BlockState, Path2D>();
  private readonly glyphs: { state: BlockState; x: number; y: number }[] = [];

  add(columns: Uint8Array, top: number, height: number): void {
    for (const run of runsOf(columns)) {
      const state = uiStateOf(run.state);
      const box = markBox(state, height);
      let path = this.paths.get(state);
      if (!path) {
        path = new Path2D();
        this.paths.set(state, path);
      }
      if (state === "starved")
        path.rect(run.x + 0.75, top + box.y + 0.75, Math.max(0, run.width - 1.5), box.h - 1.5);
      else path.rect(run.x, top + box.y, run.width, box.h);
      if (run.width >= GLYPH_MIN_PX && state !== "idle" && state !== "offShift")
        this.glyphs.push({ state, x: run.x + 7, y: top + height / 2 });
    }
  }

  paint(ctx: CanvasRenderingContext2D, p: Palette, hatches: Hatches): void {
    for (const [state, path] of this.paths) {
      const ink = p.state[state];
      if (state === "starved") {
        ctx.globalAlpha = 0.22;
        ctx.fillStyle = ink;
        ctx.fill(path);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.5;
        ctx.stroke(path);
        continue;
      }
      ctx.fillStyle = ink;
      ctx.fill(path);
      const hatch =
        state === "blocked" ? hatches.diagonal : state === "down" ? hatches.cross : null;
      if (hatch) {
        ctx.fillStyle = hatch;
        ctx.fill(path);
      }
    }
    for (const g of this.glyphs)
      drawGlyph(ctx, g.state, g.x, g.y, 8, g.state === "starved" ? p.state.starved : p.bg);
  }
}

/** A KPI as an area under its line, scaled to `max`; NaN columns are gaps. */
function paintArea(
  ctx: CanvasRenderingContext2D,
  values: Float32Array,
  max: number,
  top: number,
  height: number,
  p: Palette,
): void {
  const base = top + height - 2;
  const span = height - 6;
  const yOf = (v: number) => base - (Math.min(v, max) / max) * span;
  let open = false;
  ctx.beginPath();
  let startX = 0;
  const close = (x: number) => {
    ctx.lineTo(x, base);
    ctx.lineTo(startX, base);
    ctx.closePath();
  };
  for (let x = 0; x < values.length; x++) {
    const v = values[x] as number;
    if (Number.isNaN(v)) {
      if (open) close(x);
      open = false;
      continue;
    }
    if (!open) {
      startX = x;
      ctx.moveTo(x, base);
      open = true;
    }
    ctx.lineTo(x, yOf(v));
    ctx.lineTo(x + 1, yOf(v));
  }
  if (open) close(values.length);
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = p.muted;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.beginPath();
  open = false;
  for (let x = 0; x < values.length; x++) {
    const v = values[x] as number;
    if (Number.isNaN(v)) {
      open = false;
      continue;
    }
    if (!open) ctx.moveTo(x, yOf(v));
    else ctx.lineTo(x, yOf(v));
    ctx.lineTo(x + 1, yOf(v));
    open = true;
  }
  ctx.strokeStyle = p.muted;
  ctx.lineWidth = 1.25;
  ctx.stroke();
}

/** A band: the state's mark wherever any machine holds it, stronger the more machines do. */
function paintBand(
  ctx: CanvasRenderingContext2D,
  shares: Float32Array,
  state: "offShift" | "down",
  top: number,
  height: number,
  p: Palette,
  hatches: Hatches,
): void {
  const ink = p.state[state];
  const y = top + 3;
  const h = height - 6;
  for (let x = 0; x < shares.length; ) {
    const v = shares[x] as number;
    if (!(v > 0)) {
      x++;
      continue;
    }
    let end = x + 1;
    while (end < shares.length && Math.abs((shares[end] as number) - v) < 0.05) end++;
    ctx.globalAlpha = 0.35 + 0.65 * Math.min(1, v);
    ctx.fillStyle = ink;
    ctx.fillRect(x, y, end - x, h);
    if (state === "down" && hatches.cross) {
      ctx.fillStyle = hatches.cross;
      ctx.fillRect(x, y, end - x, h);
    }
    x = end;
  }
  ctx.globalAlpha = 1;
}

/** Each KPI track's full scale for the window: utilization is a share, the rest their max. */
export function kpiScale(raster: Raster, kpi: KpiTrack): number {
  if (kpi === "utilization") return 1;
  let max = 0;
  for (const v of raster[kpi]) if (v > max) max = v;
  return Math.max(1, max);
}

export interface LanesFrame {
  readonly ctx: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  /** Vertical scroll of the lane list, px. */
  readonly scrollTop: number;
  readonly layout: TrackLayout;
  readonly raster: Raster;
  readonly palette: Palette;
  readonly hatches: Hatches;
  /** Major and minor tick x positions, px. */
  readonly grid: { readonly major: readonly number[]; readonly minor: readonly number[] };
  readonly selected: ReadonlySet<string>;
  readonly hoverTrack: string | null;
}

/** Draws every lane that is on screen. Cost: O(width) per visible lane. */
export function paintLanes(f: LanesFrame): void {
  const { ctx, width, height, palette: p } = f;
  ctx.clearRect(0, 0, width, height);
  const states = new StateBatch();
  for (const placed of f.layout.tracks) {
    const top = placed.top - f.scrollTop;
    if (top + placed.height < 0 || top > height) continue;
    paintTrack(f, placed, top, states);
  }
  states.paint(ctx, p, f.hatches);
  // Grid over the lanes, under nothing: hairlines at the axis ticks.
  ctx.fillStyle = p.gridMinor;
  for (const x of f.grid.minor) ctx.fillRect(Math.round(x), 0, 1, height);
  ctx.fillStyle = p.gridMajor;
  for (const x of f.grid.major) ctx.fillRect(Math.round(x), 0, 1, height);
}

function paintTrack(f: LanesFrame, placed: PlacedTrack, top: number, states: StateBatch): void {
  const { ctx, width, palette: p, raster } = f;
  const { track, height } = placed;
  const selected = track.kind === "state" && f.selected.has(track.block);
  if (selected) {
    ctx.fillStyle = p.accentSoft;
    ctx.fillRect(0, top, width, height);
  } else if (f.hoverTrack === track.id) {
    ctx.fillStyle = p.hover;
    ctx.fillRect(0, top, width, height);
  }
  switch (track.kind) {
    case "state": {
      const cols = raster.states.get(track.block);
      if (cols) states.add(cols, top, height);
      break;
    }
    case "kpi":
      paintArea(ctx, raster[track.kpi], kpiScale(raster, track.kpi), top, height, p);
      break;
    case "band":
      paintBand(ctx, raster[track.band], track.band, top, height, p, f.hatches);
      break;
  }
  ctx.fillStyle = p.line;
  ctx.fillRect(0, top + height - 1, width, 1);
}

export interface OverlayFrame {
  readonly ctx: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  readonly palette: Palette;
  /** Playhead x, px; null when it is outside the window. */
  readonly playheadX: number | null;
  /** Recorded history past the playhead (after a seek back), as [x0, x1) px. */
  readonly ahead: readonly [number, number] | null;
  readonly hoverX: number | null;
}

/** The playhead, the recorded-ahead scrim and the hover line: cheap, redrawn every frame. */
export function paintOverlay(f: OverlayFrame): void {
  const { ctx, palette: p } = f;
  ctx.clearRect(0, 0, f.width, f.height);
  if (f.ahead) {
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = p.bg;
    ctx.fillRect(f.ahead[0], 0, f.ahead[1] - f.ahead[0], f.height);
    ctx.globalAlpha = 1;
  }
  if (f.hoverX !== null) {
    ctx.fillStyle = p.faint;
    ctx.fillRect(Math.round(f.hoverX), 0, 1, f.height);
  }
  if (f.playheadX !== null) {
    ctx.fillStyle = p.playhead;
    ctx.fillRect(Math.round(f.playheadX) - 1, 0, 2, f.height);
  }
}
