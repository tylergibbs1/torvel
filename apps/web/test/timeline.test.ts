import { HISTORY_STATES, type ObjectLane } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { laneStats } from "../src/data/history/run-history.ts";
import { NO_STATE, RasterScratch, rasterize, runsOf } from "../src/workspace/timeline/raster.ts";
import { createSeeker } from "../src/workspace/timeline/seek.ts";
import { axisTicks, MIN_LABEL_PX, majorStep, tickLabel } from "../src/workspace/timeline/ticks.ts";
import {
  FIT,
  FOLLOW_AT,
  followView,
  MIN_SPAN_MS,
  panView,
  startFollowing,
  type TimelineView,
  windowOf,
  xAt,
  zoomView,
} from "../src/workspace/timeline/time-window.ts";
import { adjacentChange } from "../src/workspace/timeline/timeline-store.ts";
import { layoutTracks, trackAt, tracksFor } from "../src/workspace/timeline/tracks.ts";
import { syntheticHistory } from "./timeline-fixtures.ts";

const H = 3_600_000;
const RUN = { horizonMs: 8 * H, nowMs: 8 * H };

describe("timeline window", () => {
  it("zooms about the cursor: the time under it stays under it", () => {
    const anchor = 0.3;
    const before = windowOf(FIT, RUN);
    const at = before.fromMs + (before.toMs - before.fromMs) * anchor;
    const view = zoomView(FIT, RUN, 0.25, anchor);
    const w = windowOf(view, RUN);
    expect(w.fromMs + (w.toMs - w.fromMs) * anchor).toBeCloseTo(at, 6);
    expect(w.toMs - w.fromMs).toBeCloseTo(2 * H, 6);
  });

  it("never gets narrower than a second or wider than the run, and zooming out fits again", () => {
    let view: TimelineView = FIT;
    for (let i = 0; i < 60; i++) view = zoomView(view, RUN, 0.5, 0.5);
    const w = windowOf(view, RUN);
    expect(w.toMs - w.fromMs).toBe(MIN_SPAN_MS);
    for (let i = 0; i < 60; i++) view = zoomView(view, RUN, 2, 0.5);
    expect(view).toBe(FIT);
  });

  it("pans inside the run and a pan stops Live follow", () => {
    const zoomed = startFollowing(zoomView(FIT, RUN, 0.125, 0), RUN, 0);
    expect(zoomed.kind === "zoomed" && zoomed.follow).toBe(true);
    const panned = panView(zoomed, RUN, -5 * H);
    expect(windowOf(panned, RUN).fromMs).toBe(0);
    expect(panned.kind === "zoomed" && panned.follow).toBe(false);
    const end = panView(panned, RUN, 100 * H);
    expect(windowOf(end, RUN).toMs).toBe(RUN.horizonMs);
  });

  it("follows the playhead at FOLLOW_AT and leaves the view alone while it is inside", () => {
    const view = startFollowing(zoomView(FIT, RUN, 0.125, 0), RUN, 0);
    expect(followView(view, RUN, 10_000)).toBe(view);
    const moved = followView(view, RUN, 2 * H);
    const w = windowOf(moved, RUN);
    expect((2 * H - w.fromMs) / (w.toMs - w.fromMs)).toBeCloseTo(FOLLOW_AT, 6);
    const notFollowing = panView(view, RUN, 1);
    expect(followView(notFollowing, RUN, 5 * H)).toBe(notFollowing);
  });

  it("fits what is recorded so far, in round steps, and exactly the run once it is done", () => {
    expect(windowOf(FIT, { horizonMs: 8 * H, nowMs: 4 * 60_000 })).toEqual({
      fromMs: 0,
      toMs: 5 * 60_000,
    });
    expect(windowOf(FIT, { horizonMs: 8 * H, nowMs: 95 * 60_000 }).toMs).toBe(2 * H);
    expect(windowOf(FIT, { horizonMs: 8 * H, nowMs: 8 * H }).toMs).toBe(8 * H);
  });
});

describe("time axis", () => {
  it("labels round clock times at least MIN_LABEL_PX apart", () => {
    for (const width of [180, 640, 1024, 1800]) {
      for (const span of [5_000, 90_000, 20 * 60_000, H, 8 * H, 72 * H]) {
        const w = { fromMs: 1234, toMs: 1234 + span };
        const axis = axisTicks(w, width);
        const xs = axis.major.map((t) => xAt(w, width, t.ms));
        for (let i = 1; i < xs.length; i++)
          expect((xs[i] as number) - (xs[i - 1] as number)).toBeGreaterThanOrEqual(
            MIN_LABEL_PX - 1e-6,
          );
        for (const t of axis.major) expect(t.ms % axis.stepMs).toBe(0);
      }
    }
  });

  it("reads like the sim clock, with seconds only when the step needs them", () => {
    expect(majorStep({ fromMs: 0, toMs: 8 * H }, 1000)[0]).toBe(H);
    expect(tickLabel(2.5 * H, H / 2)).toBe("02:30");
    expect(tickLabel(255_000, 15_000)).toBe("00:04:15");
    expect(tickLabel(30 * H, 6 * H)).toBe("1d 06:00");
  });
});

describe("tracks", () => {
  it("puts KPIs and bands first, then a lane per recorded block in model order", () => {
    const h = syntheticHistory(3, 16, H);
    const tracks = tracksFor(
      [
        { id: "proc_2", name: "Pack" },
        { id: "missing", name: "Never recorded" },
        { id: "proc_0", name: "Cut" },
      ],
      h,
    );
    expect(tracks.map((t) => t.id)).toEqual([
      "kpi:wip",
      "kpi:throughputPerHour",
      "kpi:utilization",
      "band:offShift",
      "band:down",
      "block:proc_2",
      "block:proc_0",
    ]);
    const layout = layoutTracks(tracks);
    const last = layout.tracks.at(-1);
    expect(trackAt(layout, (last?.top ?? 0) + 1)?.track.id).toBe("block:proc_0");
    expect(trackAt(layout, layout.height)).toBeNull();
  });
});

describe("level of detail", () => {
  const scratch = new RasterScratch();

  it("draws at most one rectangle per pixel column, however many segments a lane has", () => {
    const h = syntheticHistory(50, 4096, 8 * H);
    const w = windowOf(FIT, { horizonMs: h.horizonMs, nowMs: h.horizonMs });
    const r = rasterize(h, w, 800, scratch);
    expect(r.states.size).toBe(50);
    for (const cols of r.states.values()) expect(runsOf(cols).length).toBeLessThanOrEqual(800);
  });

  it("keeps utilization and bands exact: each column's share matches the lane's totals", () => {
    const h = syntheticHistory(4, 512, H);
    const width = 37;
    const w = { fromMs: 0, toMs: h.nowMs };
    const r = rasterize(h, w, width, scratch);
    const busy = HISTORY_STATES.indexOf("busy");
    const down = HISTORY_STATES.indexOf("down");
    const lanes = Object.values(h.objects) as ObjectLane[];
    for (let p = 0; p < width; p++) {
      const from = (p * h.nowMs) / width;
      const to = ((p + 1) * h.nowMs) / width;
      const stats = lanes.map((l) => laneStats(l, h.nowMs, from, to));
      const mean = (k: number) =>
        stats.reduce((a, s) => a + (s.stateMs[k] ?? 0) / (to - from), 0) / lanes.length;
      expect(r.utilization[p]).toBeCloseTo(mean(busy), 4);
      expect(r.down[p]).toBeCloseTo(mean(down), 4);
    }
  });

  it("marks time after now as unrecorded, and merged segments by their longest state", () => {
    const lane: ObjectLane = {
      kind: "processor",
      t: [0, 1000],
      state: [0, 0],
      occupancy: [0, 0],
      merged: [
        {
          i: 1,
          stateMs: HISTORY_STATES.map((s) => (s === "down" ? 900 : 0)),
          occupancyMean: 0,
          occupancyMax: 0,
        },
      ],
    };
    const h = syntheticHistory(0, 1, 4000);
    const run = { ...h, nowMs: 2000, toMs: 2000, objects: { m: lane } as typeof h.objects };
    const r = rasterize(run, { fromMs: 0, toMs: 4000 }, 4, scratch);
    const cols = r.states.get("m");
    expect([...(cols ?? [])]).toEqual([0, HISTORY_STATES.indexOf("down"), NO_STATE, NO_STATE]);
  });
});

describe("scrub seeks", () => {
  /** A fake clock and timer queue, so the test controls when seeks land and what they cost. */
  function harness(costMs: number) {
    let now = 0;
    const timers: { at: number; fn: () => void }[] = [];
    const seeks: number[] = [];
    const seeker = createSeeker({
      seek: (s) => {
        seeks.push(s);
        now += costMs;
      },
      now: () => now,
      setTimer: (fn, ms) => timers.push({ at: now + ms, fn }),
    });
    const advance = (ms: number) => {
      now += ms;
      for (let t = timers.shift(); t; t = timers.shift()) {
        if (t.at > now) {
          timers.unshift(t);
          break;
        }
        t.fn();
      }
    };
    return { seeker, seeks, advance };
  }

  it("sends only the latest target of a burst of pointer moves", () => {
    const { seeker, seeks, advance } = harness(1);
    for (const ms of [1000, 2000, 3000, 4000]) seeker.request(ms);
    advance(0);
    expect(seeks).toEqual([4]);
  });

  it("waits twice a slow seek's cost before the next one, then sends where the drag is now", () => {
    const { seeker, seeks, advance } = harness(100);
    seeker.request(8_000);
    advance(0);
    seeker.request(7_000);
    seeker.request(6_000);
    advance(150);
    expect(seeks).toEqual([8]);
    advance(60);
    expect(seeks).toEqual([8, 6]);
  });
});

describe("stepping between recorded changes", () => {
  it("lands on the nearest change of any lane, either way", () => {
    const h = syntheticHistory(2, 8, 8000);
    expect(adjacentChange(h, 2500, 1)).toBe(3000);
    expect(adjacentChange(h, 3000, 1)).toBe(4000);
    expect(adjacentChange(h, 3000, -1)).toBe(2000);
    expect(adjacentChange(h, 0, -1)).toBeNull();
    expect(adjacentChange(h, 7000, 1)).toBeNull();
  });
});
