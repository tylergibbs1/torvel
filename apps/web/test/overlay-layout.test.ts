import { describe, expect, it } from "vitest";
import {
  intersects,
  type OverlayCanvas,
  type OverlayId,
  type OverlayRequest,
  placeOverlays,
  type Rect,
  RULER_INSETS,
} from "../src/workspace/canvas/overlay-layout.ts";

/**
 * Canvas sizes measured in Chrome on the production-line sample: the stage at 1280×720 and
 * 1024×640, with the Properties panel closed and open.
 */
const STAGES = {
  "1280×720": { w: 975, h: 585 },
  "1280×720 + Properties": { w: 698, h: 585 },
  "1024×640": { w: 719, h: 505 },
  "1024×640 + Properties": { w: 442, h: 505 },
} as const;

/**
 * Every overlay a canvas can show at once, at its largest natural size, at rest (hovering) and
 * during a gesture (the hover pill gives way to the hint, the snap chip and the travel card, and
 * the shortcut card lists only the gesture keys).
 */
type Phase = "idle" | "gesture";
const ALL_ON: Record<Exclude<OverlayCanvas, "split">, Record<Phase, readonly OverlayRequest[]>> = {
  process: {
    idle: [
      { id: "dock", w: 205, h: 36 },
      { id: "snapshot", w: 230, h: 28 },
      { id: "legend", w: 208, h: 112 },
      { id: "minimap", w: 168, h: 104 },
    ],
    gesture: [
      { id: "dock", w: 205, h: 36 },
      { id: "tool-hint", w: 200, h: 18 },
      { id: "snap-chip", w: 230, h: 28 },
      { id: "legend", w: 208, h: 112 },
      { id: "minimap", w: 168, h: 104 },
    ],
  },
  plan: {
    idle: [
      { id: "dock", w: 290, h: 36 },
      { id: "hover-pill", w: 220, h: 28 },
      { id: "legend", w: 208, h: 112 },
      { id: "scale-bar", w: 90, h: 24 },
      { id: "hud", w: 288, h: 300 },
    ],
    gesture: [
      { id: "dock", w: 290, h: 36 },
      { id: "tool-hint", w: 220, h: 18 },
      { id: "snap-chip", w: 300, h: 28 },
      { id: "travel", w: 320, h: 64 },
      { id: "legend", w: 208, h: 112 },
      { id: "scale-bar", w: 90, h: 24 },
      { id: "hud", w: 288, h: 132 },
    ],
  },
  scene: {
    idle: [
      { id: "dock", w: 388, h: 36 },
      { id: "hover-pill", w: 220, h: 28 },
      { id: "legend", w: 208, h: 112 },
      { id: "hud", w: 288, h: 384 },
    ],
    gesture: [
      { id: "dock", w: 388, h: 36 },
      { id: "tool-hint", w: 220, h: 18 },
      { id: "snap-chip", w: 300, h: 28 },
      { id: "legend", w: 208, h: 112 },
      { id: "hud", w: 288, h: 132 },
    ],
  },
};

function expectNoOverlaps(placed: Map<OverlayId, Rect | null>, view: { w: number; h: number }) {
  const rects = [...placed].flatMap(([id, r]) => (r ? [[id, r] as const] : []));
  for (const [i, [a, ra]] of rects.entries()) {
    expect(ra.x, `${a} left`).toBeGreaterThanOrEqual(0);
    expect(ra.y, `${a} top`).toBeGreaterThanOrEqual(0);
    expect(ra.x + ra.w, `${a} right`).toBeLessThanOrEqual(view.w);
    expect(ra.y + ra.h, `${a} bottom`).toBeLessThanOrEqual(view.h);
    for (const [b, rb] of rects.slice(i + 1))
      expect(intersects(ra, rb), `${a} overlaps ${b}`).toBe(false);
  }
}

describe("canvas overlays never cover each other", () => {
  for (const [stage, view] of Object.entries(STAGES))
    for (const canvas of ["process", "plan", "scene"] as const)
      for (const phase of ["idle", "gesture"] as const)
        it(`${canvas} at ${stage}, ${phase}`, () => {
          const insets = canvas === "plan" ? RULER_INSETS : undefined;
          const requests = ALL_ON[canvas][phase];
          const placed = placeOverlays(canvas, view, requests, insets);
          expectNoOverlaps(placed, view);
          // Nothing is dropped for lack of room at these sizes, not even the scale bar.
          for (const r of requests) expect(placed.get(r.id), r.id).toBeTruthy();
        });

  for (const [stage, view] of Object.entries(STAGES))
    it(`split view at ${stage}: each pane keeps clear of the shared dock and legend`, () => {
      const shared = placeOverlays("split", view, [
        { id: "dock", w: 388, h: 36 },
        { id: "legend", w: 208, h: 112 },
      ]);
      expectNoOverlaps(shared, view);
      const taken = [...shared.values()].filter((r): r is Rect => r !== null);
      const half = Math.floor(view.w / 2);
      for (const [pane, offset, canvas] of [
        ["plan", 0, "plan"],
        ["scene", half + 1, "scene"],
      ] as const) {
        const size = { w: half, h: view.h };
        const local = taken.map((r) => ({ ...r, x: r.x - offset }));
        const own = ALL_ON[canvas].idle.filter((r) => r.id !== "dock" && r.id !== "legend");
        const insets = canvas === "plan" ? RULER_INSETS : undefined;
        const placed = placeOverlays(canvas, size, own, insets, local);
        expectNoOverlaps(placed, size);
        for (const r of placed.values())
          if (r) for (const o of local) expect(intersects(r, o), `${pane} vs stage`).toBe(false);
      }
    });

  it("lifts the shortcut card above the dock instead of covering it", () => {
    const view = STAGES["1024×640 + Properties"];
    const placed = placeOverlays("scene", view, ALL_ON.scene.idle);
    const dock = placed.get("dock");
    const hud = placed.get("hud");
    if (!dock || !hud) throw new Error("dock and card both fit");
    expect(hud.y + hud.h).toBeLessThanOrEqual(dock.y);
  });

  it("keeps the plan legend below the ruler band", () => {
    const placed = placeOverlays("plan", STAGES["1280×720"], ALL_ON.plan.idle, RULER_INSETS);
    expect(placed.get("legend")?.y).toBeGreaterThanOrEqual(RULER_INSETS.top);
  });
});
