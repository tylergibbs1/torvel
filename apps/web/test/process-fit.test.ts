import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import {
  blockBounds,
  FIT,
  fitViewport,
  NODE_H,
  NODE_TEXT_PX,
  NODE_W,
} from "../src/workspace/process/geometry.ts";

const sampleBounds = () => {
  const doc = sampleDocument();
  return blockBounds(doc.order.flatMap((id) => (doc.diagram[id] ? [doc.diagram[id]] : [])));
};

describe("flowchart default view", () => {
  it("keeps block text at or above the 11px type floor on screen at the smallest fit zoom", () => {
    expect(NODE_TEXT_PX * FIT.minZoom).toBeGreaterThanOrEqual(11);
  });

  it("never fits the sample line below the legibility floor, even in a narrow canvas", () => {
    for (const width of [400, 712, 944, 1400]) {
      const vp = fitViewport(sampleBounds(), { width, height: 470 });
      expect(vp.zoom).toBeGreaterThanOrEqual(FIT.minZoom);
    }
  });

  it("pins the diagram's top-left corner to the padding (below the run banner) instead of centring it", () => {
    const bounds = sampleBounds();
    if (!bounds) throw new Error("sample has blocks");
    const vp = fitViewport(bounds, { width: 712, height: 470 });
    expect(bounds.x * vp.zoom + vp.x).toBeCloseTo(FIT.padding);
    expect(bounds.y * vp.zoom + vp.y).toBeCloseTo(FIT.paddingTop);
  });

  it("fits a diagram that has room, but never above 100%", () => {
    const small = blockBounds([
      { x: 0, y: 0 },
      { x: 272, y: 0 },
    ]);
    expect(fitViewport(small, { width: 2000, height: 1000 }).zoom).toBe(FIT.maxZoom);
    const mid = fitViewport(small, { width: (272 + NODE_W) * 0.9 + 2 * FIT.padding, height: 800 });
    expect(mid.zoom).toBeCloseTo(0.9);
  });

  it("shows the origin at 100% when the diagram is empty", () => {
    expect(fitViewport(null, { width: 800, height: 600 })).toEqual({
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
