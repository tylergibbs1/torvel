import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import type { ModelDocument } from "../src/data/types.ts";
import { canUndo, undo } from "../src/state/history.ts";
import { createModelStore } from "../src/state/model-store.ts";
import {
  clampPaneRatio,
  MAX_PANE_RATIO,
  MIN_PANE_RATIO,
  parseViewLayout,
  visiblePanes,
} from "../src/state/view-layout.ts";
import {
  activeIds,
  IDLE,
  type Interaction,
  type InteractionEvent,
  isActive,
  nextInteraction,
} from "../src/workspace/canvas/interaction-state.ts";
import { movedPositions } from "../src/workspace/canvas/move-gesture.ts";
import { overlayPolicy } from "../src/workspace/canvas/overlay-policy.ts";
import {
  clampToFloor,
  DEFAULT_SNAP,
  nextSnapStep,
  SNAP_STEPS,
  snapPoint,
} from "../src/workspace/canvas/snapping.ts";
import { editPose, floorChanges } from "../src/workspace/three/agent-edits.ts";
import {
  detectTier,
  dueFrame,
  frameMode,
  pixelRatio,
} from "../src/workspace/three/frame-policy.ts";
import {
  distanceForViewWidth,
  FIT_MARGIN,
  fitDistance,
  fitOrthoZoom,
  fitPlan,
  fitSphere,
  fitView,
  floorToWorld,
  footprintBounds,
  MIN_FIT_RADIUS,
  openingPlanView,
  orbitQuarter,
  perspectiveViewWidth,
  planCenter,
  planFromCenter,
  topViewPolar,
  worldToFloor,
  zoomPlanAt,
} from "../src/workspace/three/framing.ts";

const run = (events: InteractionEvent[], from: Interaction = IDLE) =>
  events.reduce(nextInteraction, from);

describe("interaction state", () => {
  it("hover → press → drag → release is a move that ends idle", () => {
    const at = { x: 1, y: 1 };
    expect(run([{ type: "hover", id: "m1" }]).kind).toBe("hovering");
    const pressed = run([
      { type: "hover", id: "m1" },
      { type: "press-object", id: "m1", at },
    ]);
    expect(pressed).toEqual({ kind: "selecting", id: "m1", at });
    const moving = nextInteraction(pressed, { type: "drag", at, ids: ["m1"] });
    expect(moving).toEqual({ kind: "moving", ids: ["m1"] });
    expect(activeIds(moving)).toEqual(["m1"]);
    expect(nextInteraction(moving, { type: "release" })).toBe(IDLE);
  });

  it("returns the same object for events that do not apply", () => {
    const moving: Interaction = { kind: "moving", ids: ["a"] };
    expect(nextInteraction(moving, { type: "hover", id: "b" })).toBe(moving);
    expect(nextInteraction(moving, { type: "camera-start" })).toBe(moving);
    const hovering = run([{ type: "hover", id: "a" }]);
    expect(nextInteraction(hovering, { type: "hover", id: "a" })).toBe(hovering);
    expect(nextInteraction(IDLE, { type: "hover", id: null })).toBe(IDLE);
  });

  it("a camera drag starts only from idle or hover and ends idle", () => {
    const cam = run([{ type: "hover", id: "a" }, { type: "camera-start" }]);
    expect(cam.kind).toBe("camera-drag");
    expect(nextInteraction(cam, { type: "hover", id: "b" })).toBe(cam);
    expect(nextInteraction(cam, { type: "camera-end" })).toBe(IDLE);
  });

  it("placing ends on place-end or cancel, box-select tracks the pointer", () => {
    const placing = run([{ type: "place-start", block: "processor" }]);
    expect(placing).toEqual({ kind: "placing", block: "processor" });
    expect(nextInteraction(placing, { type: "cancel" })).toBe(IDLE);
    const box = run([
      { type: "press-empty", at: { x: 0, y: 0 } },
      { type: "drag", at: { x: 3, y: 4 }, ids: [] },
    ]);
    expect(box).toEqual({ kind: "box-select", from: { x: 0, y: 0 }, to: { x: 3, y: 4 } });
    expect(isActive(box)).toBe(true);
    expect(isActive({ kind: "hovering", id: "a" })).toBe(false);
  });
});

describe("overlay policy", () => {
  const states: Interaction[] = [
    IDLE,
    { kind: "hovering", id: "a" },
    { kind: "selecting", id: "a", at: { x: 0, y: 0 } },
    { kind: "box-select", from: { x: 0, y: 0 }, to: { x: 1, y: 1 } },
    { kind: "moving", ids: ["a"] },
    { kind: "placing", block: "queue" },
    { kind: "drawing-path", from: "a" },
    { kind: "camera-drag" },
  ];

  it("scene stays pickable only when idle, hovering or drawing a path", () => {
    for (const s of states)
      expect(overlayPolicy(s).pickable, s.kind).toBe(
        s.kind === "idle" || s.kind === "hovering" || s.kind === "drawing-path",
      );
  });

  it("the snapping chip shows exactly while moving or placing", () => {
    for (const s of states)
      expect(overlayPolicy(s).snapChip === "shown", s.kind).toBe(
        s.kind === "moving" || s.kind === "placing",
      );
  });

  it("labels and the popover step back during camera drags and moves", () => {
    expect(overlayPolicy({ kind: "camera-drag" })).toMatchObject({
      labels: "hidden",
      popover: "faded",
      cursor: "grabbing",
      chrome: "faded",
    });
    expect(overlayPolicy({ kind: "moving", ids: ["a"] })).toMatchObject({
      labels: "hidden",
      popover: "hidden",
      otherHandles: "hidden",
      cursor: "move",
    });
  });

  it("the hover pill shows only while hovering", () => {
    for (const s of states)
      expect(overlayPolicy(s).hoverPill === "shown", s.kind).toBe(s.kind === "hovering");
  });
});

describe("snapping", () => {
  it("tap-Shift cycles every step and comes back", () => {
    let step = DEFAULT_SNAP;
    const seen = new Set<number>();
    for (let i = 0; i < SNAP_STEPS.length; i++) {
      seen.add(step);
      step = nextSnapStep(step);
    }
    expect(seen.size).toBe(SNAP_STEPS.length);
    expect(step).toBe(DEFAULT_SNAP);
  });

  it("snaps to the step without float noise; Alt bypasses", () => {
    expect(snapPoint({ at: { x: 3.26, y: 7.74 }, step: 0.5, bypass: false })).toEqual({
      at: { x: 3.5, y: 7.5 },
      snapped: true,
    });
    expect(snapPoint({ at: { x: 0.3, y: 0.7 }, step: 0.1, bypass: false }).at).toEqual({
      x: 0.3,
      y: 0.7,
    });
    expect(snapPoint({ at: { x: 3.26, y: 7.74 }, step: 0.5, bypass: true })).toEqual({
      at: { x: 3.26, y: 7.74 },
      snapped: false,
    });
  });

  it("keeps a footprint on the floor, honouring quarter turns", () => {
    const floor = { width: 20, depth: 10 };
    expect(clampToFloor({ x: -5, y: 50 }, { w: 4, d: 2, rotation: 0 }, floor)).toEqual({
      x: 2,
      y: 9,
    });
    expect(clampToFloor({ x: -5, y: 50 }, { w: 4, d: 2, rotation: 90 }, floor)).toEqual({
      x: 1,
      y: 8,
    });
  });
});

describe("fit framing", () => {
  const layout = { width: 40, depth: 20 };

  it("maps floor ⇄ world around the floor centre", () => {
    expect(floorToWorld(layout, { x: 20, y: 10 })).toEqual([0, 0, 0]);
    expect(worldToFloor(layout, -20, -10)).toEqual({ x: 0, y: 0 });
  });

  it("bounds follow rotated footprints and selections", () => {
    const fps = {
      a: { x: 5, y: 5, w: 4, d: 2, rotation: 0 },
      b: { x: 15, y: 5, w: 4, d: 2, rotation: 90 },
    };
    expect(footprintBounds(fps)).toEqual({ minX: 3, minY: 3, maxX: 16, maxY: 7 });
    expect(footprintBounds(fps, ["b"])).toEqual({ minX: 14, minY: 3, maxX: 16, maxY: 7 });
    expect(footprintBounds(fps, ["missing"])).toBeNull();
  });

  it("fit sphere is the bounds diagonal plus margin, never below the minimum", () => {
    const s = fitSphere(layout, { minX: 0, minY: 0, maxX: 6, maxY: 8 }, { height: 0 });
    expect(s.radius).toBeCloseTo(5 * FIT_MARGIN);
    expect(s.center[0]).toBeCloseTo(-17);
    expect(s.center[2]).toBeCloseTo(-6);
    expect(fitSphere(layout, { minX: 1, minY: 1, maxX: 1.2, maxY: 1.2 }).radius).toBe(
      MIN_FIT_RADIUS,
    );
  });

  it("the fitted perspective distance keeps the sphere inside the narrower field", () => {
    const r = 10;
    for (const aspect of [0.5, 1, 2]) {
      const d = fitDistance(r, 40, aspect);
      const vHalf = (20 * Math.PI) / 180;
      const hHalf = Math.atan(Math.tan(vHalf) * aspect);
      expect(Math.asin(r / d)).toBeCloseTo(Math.min(vHalf, hHalf));
    }
    expect(fitOrthoZoom(10, { width: 800, height: 400 })).toBe(20);
  });

  it("view width and distance are inverses", () => {
    const w = perspectiveViewWidth(30, 36, 1.6);
    expect(distanceForViewWidth(w, 36, 1.6)).toBeCloseTo(30);
  });

  it("top view toggles and orbit snaps to quarter turns", () => {
    expect(topViewPolar(Math.PI / 3)).toBe(0);
    expect(topViewPolar(0.05)).toBe(Math.PI / 4);
    expect(orbitQuarter(0.2, 1)).toBeCloseTo(Math.PI / 2);
    expect(orbitQuarter(Math.PI / 2 - 0.1, -1)).toBeCloseTo(0);
  });

  it("plan fit centres the bounds; zoom keeps the point under the cursor fixed", () => {
    const v = fitPlan({ minX: 0, minY: 0, maxX: 40, maxY: 20 }, { w: 896, h: 600 });
    expect(v.s).toBe(20);
    expect(planCenter(v, { w: 896, h: 600 }).target).toEqual({ x: 20, y: 10 });
    const z = zoomPlanAt(v, 2, 100, 50);
    expect((100 - z.tx) / z.s).toBeCloseTo((100 - v.tx) / v.s);
    const back = planFromCenter({ x: 20, y: 10 }, 896 / 20, { w: 896, h: 600 });
    expect(back.s).toBeCloseTo(v.s);
    expect(back.tx).toBeCloseTo(v.tx);
  });
});

describe("frame driver policy", () => {
  const base = { visible: true, running: false, animating: false, tier: "high" as const };

  it("renders on demand when idle, capped while running, nothing when hidden", () => {
    expect(frameMode(base)).toEqual({ kind: "demand" });
    expect(frameMode({ ...base, running: true })).toEqual({ kind: "capped", fps: 60 });
    expect(frameMode({ ...base, running: true, tier: "low" })).toEqual({ kind: "capped", fps: 30 });
    expect(frameMode({ ...base, animating: true })).toEqual({ kind: "capped", fps: 30 });
    expect(frameMode({ ...base, running: true, visible: false })).toEqual({ kind: "paused" });
  });

  it("caps frames with a little slack and pixel ratio by tier", () => {
    expect(dueFrame(1015, 1000, 60)).toBe(true);
    expect(dueFrame(1010, 1000, 60)).toBe(false);
    expect(dueFrame(1032, 1000, 30)).toBe(true);
    expect(pixelRatio("high", 3)).toBe(2);
    expect(pixelRatio("low", 2)).toBe(1);
  });

  it("software renderers start on the low tier", () => {
    expect(detectTier("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))", 8)).toBe("low");
    expect(detectTier("ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro)", 12)).toBe("high");
  });
});

describe("split view layout", () => {
  it("clamps the ratio to 0.15–0.85 and parses junk to the default", () => {
    expect(clampPaneRatio(0.01)).toBe(MIN_PANE_RATIO);
    expect(clampPaneRatio(2)).toBe(MAX_PANE_RATIO);
    expect(parseViewLayout({ split: "yes", ratio: Number.NaN })).toEqual({
      split: false,
      ratio: 0.5,
    });
  });

  it("shows both panes on either spatial tab when split", () => {
    expect(visiblePanes({ split: true, ratio: 0.5 }, "3d")).toEqual({ plan: true, scene: true });
    expect(visiblePanes({ split: false, ratio: 0.5 }, "layout")).toEqual({
      plan: true,
      scene: false,
    });
    expect(visiblePanes({ split: true, ratio: 0.5 }, "process")).toEqual({
      plan: false,
      scene: false,
    });
  });
});

describe("agent edits", () => {
  it("finds added and moved equipment, ignoring untouched", () => {
    const before = sampleDocument();
    const [first, second] = before.order;
    if (!first || !second) throw new Error("sample has blocks");
    const fp = before.layout.footprints[first];
    if (!fp) throw new Error("sample has footprints");
    const after: ModelDocument = {
      ...before,
      layout: {
        ...before.layout,
        footprints: { ...before.layout.footprints, [first]: { ...fp, x: fp.x + 2 } },
      },
    };
    expect(floorChanges(before, after)).toEqual([{ kind: "moved", id: first, from: fp }]);
    const without: ModelDocument = {
      ...before,
      blocks: Object.fromEntries(Object.entries(before.blocks).filter(([id]) => id !== second)),
    };
    expect(floorChanges(without, before)).toEqual([{ kind: "added", id: second }]);
  });

  it("drops, then glows out", () => {
    const added = { kind: "added", id: "a" } as const;
    expect(editPose(added, 0)).toMatchObject({ progress: 0, lift: 3, glow: 1, done: false });
    expect(editPose(added, 600)).toMatchObject({ progress: 1, lift: 0 });
    expect(editPose(added, 2000).done).toBe(true);
  });
});

describe("move commit", () => {
  it("a whole drag lands as one undo step", () => {
    const doc = sampleDocument();
    const store = createModelStore({
      project: { id: "p", name: "p", revision: 1 } as never,
      document: doc,
    });
    const [a, b] = doc.order;
    if (!a || !b) throw new Error("sample has blocks");
    store.getState().moveFootprints({ [a]: { x: 3, y: 3 }, [b]: { x: 9, y: 3 } }, "Move");
    const h = store.getState().history;
    expect(h.present.layout.footprints[a]).toMatchObject({ x: 3, y: 3 });
    expect(canUndo(h)).toBe(true);
    expect(undo(h).present).toBe(doc);
  });

  it("keeps a turned footprint on the floor by its turned size, not its unturned one", () => {
    const doc = sampleDocument();
    const [a] = doc.order;
    const fa = a ? doc.layout.footprints[a] : undefined;
    if (!a || !fa) throw new Error("sample has footprints");
    const store = createModelStore({
      project: { id: "p", name: "p", revision: 1 } as never,
      document: doc,
    });
    // 4 m long, 1 m deep, turned a quarter: it reaches 0.5 m either side along x.
    store.getState().setFootprint(a, { x: 0.6, y: 5, w: 4, d: 1, rotation: 90 }, "Turn");
    expect(store.getState().history.present.layout.footprints[a]).toMatchObject({ x: 0.6, y: 5 });
  });

  it("several footprints change position, size and turn in one undo step", () => {
    const doc = sampleDocument();
    const [a, b] = doc.order;
    const fa = a ? doc.layout.footprints[a] : undefined;
    const fb = b ? doc.layout.footprints[b] : undefined;
    if (!a || !b || !fa || !fb) throw new Error("sample has footprints");
    const store = createModelStore({
      project: { id: "p", name: "p", revision: 1 } as never,
      document: doc,
    });
    store
      .getState()
      .setFootprints({ [a]: { ...fa, rotation: 90 }, [b]: { ...fb, rotation: 90 } }, "Turn");
    const h = store.getState().history;
    expect(h.present.layout.footprints[a]?.rotation).toBe(90);
    expect(h.present.layout.footprints[b]?.rotation).toBe(90);
    expect(undo(h).present).toBe(doc);
  });
});

describe("move snapping", () => {
  it("snaps the grabbed footprint and carries the selection by the same delta", () => {
    const doc = sampleDocument();
    const [a, b] = doc.order;
    if (!a || !b) throw new Error("sample has blocks");
    const fa = doc.layout.footprints[a];
    const fb = doc.layout.footprints[b];
    if (!fa || !fb) throw new Error("sample has footprints");
    const out = movedPositions(doc, a, [a, b], { x: 1.13, y: 0 }, { step: 0.5, bypass: false });
    const dx = (out[a]?.x ?? 0) - fa.x;
    expect(((fa.x + dx) * 2) % 1).toBeCloseTo(0);
    expect((out[b]?.x ?? 0) - fb.x).toBeCloseTo(dx);
    const free = movedPositions(doc, a, [a], { x: 1.13, y: 0 }, { step: 0.5, bypass: true });
    expect(free[a]?.x).toBeCloseTo(fa.x + 1.13);
  });
});

describe("render loop discipline", () => {
  it("switches frameloops only through setFrameloop (set({ frameloop }) leaves the clock stopped)", () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) ? [p] : [];
      });
    const offenders = walk(join(import.meta.dirname, "../src")).filter((f) =>
      /set\(\s*\{\s*frameloop/.test(readFileSync(f, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});

describe("split view opening", () => {
  // The bug: after an orbit and a wheel step in 3D, turning split on gave the plan the scene
  // camera's pose, which looked far off the floor, so the plan opened on empty grid.
  it("opens the plan on every block, at any pane size", () => {
    const { layout } = sampleDocument();
    for (const size of [
      { w: 300, h: 700 },
      { w: 720, h: 800 },
      { w: 1400, h: 500 },
    ]) {
      const v = openingPlanView(layout, size);
      for (const [id, f] of Object.entries(layout.footprints)) {
        const x = f.x * v.s + v.tx;
        const y = f.y * v.s + v.ty;
        expect(x >= 0 && x <= size.w && y >= 0 && y <= size.h, `${id} at ${size.w}×${size.h}`).toBe(
          true,
        );
      }
    }
  });

  it("never opens the plan on the 3D camera's pose", () => {
    const src = join(import.meta.dirname, "../src/workspace/layout");
    const readers = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f))
      .filter((f) => /lastSyncedView/.test(readFileSync(join(src, f), "utf8")));
    expect(readers).toEqual([]);
  });
});

describe("tight view fit", () => {
  it("frames a long line by its projected extent, not its bounding sphere", () => {
    // A 40 m line along x seen from the front (azimuth 0, polar 60°), 2:1 canvas.
    const pts = [
      [-20, 0, 0],
      [20, 0, 0],
    ] as const;
    const fit = fitView(pts, [0, 0, 0], {
      azimuth: 0,
      polar: Math.PI / 3,
      fovDeg: 36,
      aspect: 2,
      margin: 1,
    });
    const tanH = Math.tan((18 * Math.PI) / 180) * 2;
    expect(fit.distance).toBeCloseTo(20 / tanH);
    expect(fit.distance).toBeLessThan(fitDistance(20, 36, 2));
    expect(fit.halfWidth).toBeCloseTo(20);
    expect(fit.halfHeight).toBeCloseTo(0);
  });

  it("stands further back for points nearer the camera than the target", () => {
    const view = { azimuth: 0, polar: Math.PI / 2, fovDeg: 36, aspect: 1, margin: 1 };
    const near = fitView([[5, 0, 4]], [0, 0, 0], view);
    const far = fitView([[5, 0, -4]], [0, 0, 0], view);
    expect(near.distance - far.distance).toBeCloseTo(8);
  });
});
