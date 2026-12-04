/**
 * 3D picking without a GPU: a ray against oriented machine boxes through a floor grid index.
 * Hover and click in the 3D view both go through `pickBlock`, so this is what a click selects.
 */
import { SCENE_THEMES } from "@torvel/ui";
import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import { outlineStyles } from "../src/workspace/three/outline-style.ts";
import type { Ray } from "../src/workspace/three/pick.ts";
import { buildPickIndex, type PickBox, pickBlock, pickBoxes } from "../src/workspace/three/pick.ts";

const box = (id: string, x: number, z: number, w = 2, d = 2, top = 2, rotation = 0): PickBox => ({
  id,
  centre: [x, z],
  half: [w / 2, d / 2],
  bottom: 0,
  top,
  turn: (rotation * Math.PI) / 180,
});

const ray = (origin: [number, number, number], towards: [number, number, number]): Ray => {
  const d = towards.map((v, i) => v - (origin[i] as number)) as [number, number, number];
  const n = Math.hypot(...d);
  return { origin, dir: [d[0] / n, d[1] / n, d[2] / n] };
};

describe("3D picking", () => {
  it("returns the nearest box along the ray: an occluder in front wins", () => {
    const index = buildPickIndex([box("front", 0, 0), box("behind", 6, 0)]);
    expect(pickBlock(index, ray([-20, 1, 0], [20, 1, 0]))).toBe("front");
    expect(pickBlock(index, ray([20, 1, 0], [-20, 1, 0]))).toBe("behind");
  });

  it("picks a box seen over a shorter one, and nothing past every box", () => {
    const index = buildPickIndex([box("low", 0, 0, 2, 2, 0.5), box("tall", 4, 0, 2, 2, 3)]);
    expect(pickBlock(index, ray([-10, 1.5, 0], [4, 1.5, 0]))).toBe("tall");
    expect(pickBlock(index, ray([-10, 5, 0], [10, 5, 0]))).toBeNull();
    expect(pickBlock(index, ray([0, 10, 10], [0, 0, 30]))).toBeNull();
  });

  it("lifts a box on an upper level: a ray under its floor passes beneath it", () => {
    const upper: PickBox = { ...box("mezz", 0, 0, 2, 2, 6), bottom: 4 };
    const index = buildPickIndex([upper]);
    expect(pickBlock(index, ray([-10, 2, 0], [10, 2, 0]))).toBeNull();
    expect(pickBlock(index, ray([-10, 5, 0], [10, 5, 0]))).toBe("mezz");
  });

  it("turns the box with the machine", () => {
    // 6 m long along x, 1 m deep; turned 90° it runs along z instead.
    const index = buildPickIndex([box("long", 0, 0, 6, 1, 1, 90)]);
    expect(pickBlock(index, ray([0, 10, 2.5], [0, 0, 2.5]))).toBe("long");
    expect(pickBlock(index, ray([2.5, 10, 0], [2.5, 0, 0]))).toBeNull();
  });

  it("agrees with testing every box, on a dense floor", () => {
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const boxes = Array.from({ length: 400 }, (_, i) =>
      box(
        `b${i}`,
        rnd() * 200 - 100,
        rnd() * 200 - 100,
        1 + rnd() * 3,
        1 + rnd() * 3,
        0.5 + rnd() * 3,
        rnd() * 360,
      ),
    );
    const index = buildPickIndex(boxes);
    const brute = buildPickIndex(boxes, { cell: 1e6 });
    for (let i = 0; i < 300; i++) {
      const r = ray(
        [rnd() * 300 - 150, 5 + rnd() * 60, rnd() * 300 - 150],
        [rnd() * 200 - 100, 0, rnd() * 200 - 100],
      );
      expect(pickBlock(index, r)).toBe(pickBlock(brute, r));
    }
  });

  it("builds one box per machine drawn on the sample floor, and picks one from above", () => {
    const doc = sampleDocument();
    const boxes = pickBoxes(doc);
    expect(boxes.length).toBeGreaterThan(0);
    for (const b of boxes) expect(doc.layout.footprints[b.id]).toBeDefined();
    const first = boxes[0] as PickBox;
    const [x, z] = first.centre;
    expect(pickBlock(buildPickIndex(boxes), ray([x, 50, z], [x, 0, z]))).toBe(first.id);
  });
});

describe("3D outlines", () => {
  it.each(Object.values(SCENE_THEMES))(
    "$appearance: selection and hover show through what covers them",
    (theme) => {
      const s = outlineStyles(theme);
      expect(s.selected.xRay).toBe(true);
      expect(s.hovered.xRay).toBe(true);
      expect(s.selected.hidden).toBe(theme.outline.occluded);
      expect(s.hovered.hidden).toBe(theme.outline.hoverOccluded);
    },
  );
});
