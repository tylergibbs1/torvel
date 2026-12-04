import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import {
  blockBounds,
  FIT,
  fitViewport,
  NODE_H,
  NODE_TEXT_PX,
  NODE_W,
  nodeDetail,
  OVERVIEW_BELOW,
  USER_MIN_ZOOM,
} from "../src/workspace/process/geometry.ts";

const sampleBounds = () => {
  const doc = sampleDocument();
  return blockBounds(doc.order.flatMap((id) => (doc.diagram[id] ? [doc.diagram[id]] : [])));
};

/** Flowchart canvas sizes (px) for these windows, Properties closed and open. */
const CANVASES = {
  "1280×720": [
    { width: 975, height: 585 },
    { width: 698, height: 585 },
  ],
  "1440×900": [
    { width: 1135, height: 765 },
    { width: 858, height: 765 },
  ],
  "1024×640": [
    { width: 719, height: 505 },
    { width: 442, height: 505 },
  ],
} as const;

describe("the view on open", () => {
  // Regression: the open view fitted all 11 blocks by shrinking them into the text-free
  // overview (61% at 1440×900, 52% at 1280×720), so every block was a blank card. Names stay
  // legible by default; a wide line scrolls sideways instead. There is one fit policy, so
  // opening a project and "Fit scene" frame the same view.
  for (const [win, sizes] of Object.entries(CANVASES))
    it(`shows every visible block's name at 11px or more at ${win}`, () => {
      for (const canvas of sizes) {
        const vp = fitViewport(sampleBounds(), canvas, "open");
        expect(nodeDetail(vp.zoom), `${win} ${canvas.width}px`).toBe("full");
        expect(NODE_TEXT_PX * vp.zoom).toBeGreaterThanOrEqual(11);
      }
    });

  it("fits the sample's height and starts at its left edge, scrolling sideways for the rest", () => {
    const doc = sampleDocument();
    for (const canvas of Object.values(CANVASES).flat()) {
      const vp = fitViewport(sampleBounds(), canvas, "open");
      const xs = doc.order.flatMap((id) => (doc.diagram[id] ? [doc.diagram[id].x] : []));
      for (const id of doc.order) {
        const p = doc.diagram[id];
        if (!p) continue;
        const y = vp.y + p.y * vp.zoom;
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y + NODE_H * vp.zoom).toBeLessThanOrEqual(canvas.height);
      }
      expect(vp.x + Math.min(...xs) * vp.zoom).toBeCloseTo(FIT.padding);
    }
  });

  it("fits every block when the canvas is wide enough at a legible zoom", () => {
    const vp = fitViewport(sampleBounds(), { width: 2600, height: 900 }, "open");
    const doc = sampleDocument();
    for (const id of doc.order) {
      const p = doc.diagram[id];
      if (p) expect(vp.x + (p.x + NODE_W) * vp.zoom).toBeLessThanOrEqual(2600);
    }
  });

  it("draws block text only at zooms where it stays at or above 11px", () => {
    for (let z = 0.25; z <= 2.5; z += 0.01)
      if (nodeDetail(z) === "full") expect(NODE_TEXT_PX * z).toBeGreaterThanOrEqual(11);
    expect(nodeDetail(0.5)).toBe("overview");
    expect(nodeDetail(1)).toBe("full");
  });
});

describe("Fit scene", () => {
  // Regression: Fit scene used the open view's legible floor, so at 1440×900 it stayed at 85%
  // and cut the line off. Asked to fit, the canvas shows every block; names shorten instead.
  for (const [win, sizes] of Object.entries(CANVASES))
    it(`shows every block at ${win}`, () => {
      const doc = sampleDocument();
      for (const canvas of sizes) {
        const vp = fitViewport(sampleBounds(), canvas, "all");
        expect(vp.zoom).toBeGreaterThanOrEqual(USER_MIN_ZOOM);
        for (const id of doc.order) {
          const p = doc.diagram[id];
          if (!p) continue;
          const x = vp.x + p.x * vp.zoom;
          const y = vp.y + p.y * vp.zoom;
          expect(x, `${win} ${canvas.width}px ${id}`).toBeGreaterThanOrEqual(0);
          expect(x + NODE_W * vp.zoom, `${win} ${canvas.width}px ${id}`).toBeLessThanOrEqual(
            canvas.width,
          );
          expect(y).toBeGreaterThanOrEqual(0);
          expect(y + NODE_H * vp.zoom).toBeLessThanOrEqual(canvas.height);
        }
      }
    });
});

describe("flowchart default view", () => {
  it("never opens below the legibility floor, even in a narrow canvas", () => {
    for (const width of [400, 712, 944, 1400]) {
      const vp = fitViewport(sampleBounds(), { width, height: 470 }, "open");
      expect(vp.zoom).toBeGreaterThanOrEqual(OVERVIEW_BELOW);
      expect(nodeDetail(vp.zoom)).toBe("full");
    }
  });

  it("pins the diagram's top-left corner to the padding (below the run banner) instead of centring it", () => {
    const bounds = sampleBounds();
    if (!bounds) throw new Error("sample has blocks");
    const vp = fitViewport(bounds, { width: 712, height: 470 }, "open");
    expect(bounds.x * vp.zoom + vp.x).toBeCloseTo(FIT.padding);
    expect(bounds.y * vp.zoom + vp.y).toBeCloseTo(FIT.paddingTop);
  });

  it("fits a diagram that has room, but never above 100%", () => {
    const small = blockBounds([
      { x: 0, y: 0 },
      { x: 272, y: 0 },
    ]);
    expect(fitViewport(small, { width: 2000, height: 1000 }, "open").zoom).toBe(FIT.maxZoom);
    const mid = fitViewport(
      small,
      { width: (272 + NODE_W) * 0.9 + 2 * FIT.padding, height: 800 },
      "open",
    );
    expect(mid.zoom).toBeCloseTo(0.9);
  });

  it("shows the origin at 100% when the diagram is empty", () => {
    expect(fitViewport(null, { width: 800, height: 600 }, "open")).toEqual({
      x: FIT.padding,
      y: FIT.paddingTop,
      zoom: FIT.maxZoom,
    });
  });

  it("measures block bounds from top-left corners plus the block size", () => {
    expect(
      blockBounds([
        { x: 10, y: 20 },
        { x: 100, y: -5 },
      ]),
    ).toEqual({ x: 10, y: -5, width: 90 + NODE_W, height: 25 + NODE_H });
    expect(blockBounds([])).toBeNull();
  });
});
