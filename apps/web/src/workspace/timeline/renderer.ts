import type { RunHistory } from "@torvel/contracts";
import {
  type Hatches,
  makeHatches,
  type Palette,
  paintLanes,
  paintOverlay,
  readPalette,
} from "./paint.ts";
import { type Raster, RasterScratch, rasterize } from "./raster.ts";
import { axisTicks } from "./ticks.ts";
import { type TimeWindow, xAt } from "./time-window.ts";
import type { TrackLayout } from "./tracks.ts";

/**
 * Draws the run timeline's lanes on two stacked canvases, outside React: the lanes (redrawn
 * when the history, window, size, scroll, selection or theme change) and an overlay with the
 * playhead, the recorded-ahead scrim and the hover line (redrawn every frame the playhead
 * moves, which is all a scrub costs). Each draw happens at most once per animation frame.
 */
export interface LaneInputs {
  readonly history: Readonly<RunHistory> | null;
  readonly version: number;
  readonly layout: TrackLayout;
  readonly window: TimeWindow;
  readonly selected: ReadonlySet<string>;
  readonly hoverTrack: string | null;
}

export interface OverlayInputs {
  readonly playheadMs: number | null;
  readonly hoverMs: number | null;
}

/** Frame timings, for the performance budget (see TimelineView's `data-frame-ms`). */
export interface DrawStats {
  lanesMs: number;
  /** The level-of-detail pass alone (part of lanesMs). */
  rasterMs: number;
  overlayMs: number;
  lanesDraws: number;
}

export class TimelineRenderer {
  private lanesCtx: CanvasRenderingContext2D;
  private overlayCtx: CanvasRenderingContext2D;
  private palette: Palette;
  private hatches: Hatches;
  private readonly scratch = new RasterScratch();
  private raster: Raster | null = null;
  private rasterKey = "";
  private width = 1;
  private height = 1;
  private dpr = 1;
  private scrollTop = 0;
  private lanes: LaneInputs | null = null;
  private overlay: OverlayInputs = { playheadMs: null, hoverMs: null };
  private frame = 0;
  private dirtyLanes = true;
  private dirtyOverlay = true;
  readonly stats: DrawStats = { lanesMs: 0, rasterMs: 0, overlayMs: 0, lanesDraws: 0 };

  private readonly lanesCanvas: HTMLCanvasElement;
  private readonly overlayCanvas: HTMLCanvasElement;

  constructor(lanesCanvas: HTMLCanvasElement, overlayCanvas: HTMLCanvasElement) {
    this.lanesCanvas = lanesCanvas;
    this.overlayCanvas = overlayCanvas;
    const a = lanesCanvas.getContext("2d");
    const b = overlayCanvas.getContext("2d");
    if (!a || !b) throw new Error("timeline: no 2D canvas context");
    this.lanesCtx = a;
    this.overlayCtx = b;
    this.palette = readPalette();
    this.hatches = makeHatches(a, this.palette, 1);
  }

  /** Re-reads the token colours (after a theme switch). */
  retheme(): void {
    this.palette = readPalette();
    this.hatches = makeHatches(this.lanesCtx, this.palette, this.dpr);
    this.invalidate();
  }

  resize(width: number, height: number, dpr: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height && dpr === this.dpr) return;
    this.width = w;
    this.height = h;
    if (dpr !== this.dpr) {
      this.dpr = dpr;
      this.hatches = makeHatches(this.lanesCtx, this.palette, dpr);
    }
    for (const c of [this.lanesCanvas, this.overlayCanvas]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    this.invalidate();
  }

  setScroll(scrollTop: number): void {
    if (scrollTop === this.scrollTop) return;
    this.scrollTop = scrollTop;
    this.dirtyLanes = true;
    this.schedule();
  }

  setLanes(inputs: LaneInputs): void {
    this.lanes = inputs;
    this.dirtyLanes = true;
    this.dirtyOverlay = true;
    this.schedule();
  }

  setOverlay(inputs: OverlayInputs): void {
    const o = this.overlay;
    if (o.playheadMs === inputs.playheadMs && o.hoverMs === inputs.hoverMs) return;
    this.overlay = inputs;
    this.dirtyOverlay = true;
    this.schedule();
  }

  /** Draws now (for measurements), instead of on the next animation frame. */
  flush(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.draw();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
  }

  private invalidate(): void {
    this.dirtyLanes = true;
    this.dirtyOverlay = true;
    this.schedule();
  }

  private schedule(): void {
    if (this.frame === 0) this.frame = requestAnimationFrame(() => this.draw());
  }

  private draw(): void {
    this.frame = 0;
    if (this.dirtyLanes) this.drawLanes();
    if (this.dirtyOverlay) this.drawOverlay();
  }

  private drawLanes(): void {
    this.dirtyLanes = false;
    const t0 = performance.now();
    const ctx = this.lanesCtx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const lanes = this.lanes;
    if (!lanes?.history) {
      ctx.clearRect(0, 0, this.width, this.height);
      return;
    }
    const w = lanes.window;
    const key = `${lanes.version}:${w.fromMs}:${w.toMs}:${this.width}`;
    if (key !== this.rasterKey || !this.raster) {
      this.raster = rasterize(lanes.history, w, this.width, this.scratch);
      this.rasterKey = key;
      this.stats.rasterMs = performance.now() - t0;
    }
    const axis = axisTicks(w, this.width);
    paintLanes({
      ctx,
      width: this.width,
      height: this.height,
      scrollTop: this.scrollTop,
      layout: lanes.layout,
      raster: this.raster,
      palette: this.palette,
      hatches: this.hatches,
      grid: {
        major: axis.major.map((t) => xAt(w, this.width, t.ms)),
        minor: axis.minor.map((ms) => xAt(w, this.width, ms)),
      },
      selected: lanes.selected,
      hoverTrack: lanes.hoverTrack,
    });
    this.stats.lanesMs = performance.now() - t0;
    this.stats.lanesDraws++;
  }

  private drawOverlay(): void {
    this.dirtyOverlay = false;
    const t0 = performance.now();
    const ctx = this.overlayCtx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const lanes = this.lanes;
    const { playheadMs, hoverMs } = this.overlay;
    if (!lanes) {
      ctx.clearRect(0, 0, this.width, this.height);
      return;
    }
    const w = lanes.window;
    const inside = (ms: number | null) => ms !== null && ms >= w.fromMs && ms <= w.toMs;
    const x = (ms: number) => xAt(w, this.width, ms);
    const now = lanes.history?.nowMs ?? null;
    const ahead =
      playheadMs !== null && now !== null && now > playheadMs + 1
        ? ([Math.max(0, x(playheadMs)), Math.min(this.width, x(now))] as const)
        : null;
    paintOverlay({
      ctx,
      width: this.width,
      height: this.height,
      palette: this.palette,
      playheadX: inside(playheadMs) ? x(playheadMs as number) : null,
      // Under 2 px is the push and the frame arriving a moment apart, not a seek back.
      ahead: ahead && ahead[1] - ahead[0] >= 2 ? ahead : null,
      hoverX: inside(hoverMs) ? x(hoverMs as number) : null,
    });
    this.stats.overlayMs = performance.now() - t0;
  }
}
