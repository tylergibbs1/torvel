import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import {
  boundsCorners,
  footprintBounds,
  SCENE_VIEW,
  sceneFit,
} from "../src/workspace/three/framing.ts";

type Vec3 = readonly [number, number, number];

/** Where a world point lands on screen for a camera looking at `center` from (azimuth, polar). */
function project(
  q: Vec3,
  center: Vec3,
  distance: number,
  view: { azimuth: number; polar: number; width: number; height: number },
) {
  const { azimuth: th, polar: ph } = view;
  const fwd: Vec3 = [-Math.sin(ph) * Math.sin(th), -Math.cos(ph), -Math.sin(ph) * Math.cos(th)];
  const right: Vec3 = [Math.cos(th), 0, -Math.sin(th)];
  const up: Vec3 = [
    right[1] * fwd[2] - right[2] * fwd[1],
    right[2] * fwd[0] - right[0] * fwd[2],
    right[0] * fwd[1] - right[1] * fwd[0],
  ];
  const p = [q[0] - center[0], q[1] - center[1], q[2] - center[2]] as const;
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const depth = distance + dot(p, fwd);
  const tanV = Math.tan((SCENE_VIEW.fovDeg * Math.PI) / 360);
  const tanH = tanV * (view.width / view.height);
  return {
    x: view.width / 2 + (dot(p, right) / depth / tanH) * (view.width / 2),
    y: view.height / 2 - (dot(p, up) / depth / tanV) * (view.height / 2),
  };
}

/** The 3D canvas at these windows, Properties closed. */
const CANVASES = [
  { width: 1135, height: 765 },
  { width: 975, height: 585 },
  { width: 719, height: 505 },
];

describe("3D scene framing", () => {
  // Regression: the default camera cut off the first block, and the overlays (State legend at
  // the top, view toolbar at the bottom) covered parts of the line. The fit keeps every corner
  // of the scene inside the canvas area the overlays leave clear.
  it("shows every block clear of the overlays, at the start angle", () => {
    const { layout } = sampleDocument();
    const line = footprintBounds(layout.footprints);
    if (!line) throw new Error("sample has footprints");
    // The sample is a long line (its fit is set by width); a square floor's is set by height.
    const square = { minX: 10, minY: 2, maxX: 30, maxY: 22 };
    const view = SCENE_VIEW.start;
    for (const bounds of [line, square])
      for (const canvas of CANVASES) {
        const { center, fit } = sceneFit(layout, bounds, { ...view, canvas });
        const inset = SCENE_VIEW.overlayInsetPx;
        const xs: number[] = [];
        const ys: number[] = [];
        for (const corner of boundsCorners(layout, bounds, SCENE_VIEW.frameHeight)) {
          const s = project(corner, center, fit.distance, { ...view, ...canvas });
          xs.push(s.x);
          ys.push(s.y);
          expect(s.x).toBeGreaterThanOrEqual(0);
          expect(s.x).toBeLessThanOrEqual(canvas.width);
          expect(s.y, `${canvas.width}px top`).toBeGreaterThanOrEqual(inset);
          expect(s.y, `${canvas.width}px bottom`).toBeLessThanOrEqual(canvas.height - inset);
        }
        // Not a loose fit either: the scene fills most of the clear width or height.
        const fillX = (Math.max(...xs) - Math.min(...xs)) / canvas.width;
        const fillY = (Math.max(...ys) - Math.min(...ys)) / (canvas.height - 2 * inset);
        expect(Math.max(fillX, fillY), `${canvas.width}px fill`).toBeGreaterThan(0.75);
      }
  });
});
