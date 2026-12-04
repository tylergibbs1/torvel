import { describe, expect, it } from "vitest";
import type { Footprint, XY } from "../src/data/types.ts";
import {
  cornerAt,
  handlesFor,
  resizeFootprint,
  rotateFootprint,
} from "../src/workspace/layout/handles.ts";

const fp = (over: Partial<Footprint> = {}): Footprint => ({
  x: 5,
  y: 5,
  w: 2,
  d: 2,
  rotation: 0,
  ...over,
});
const close = (a: XY, b: XY) => {
  expect(a.x).toBeCloseTo(b.x);
  expect(a.y).toBeCloseTo(b.y);
};
const free = { step: 0.5, bypass: true } as const;
const snapped = { step: 0.5, bypass: false } as const;

describe("footprint resize handles", () => {
  it("drags a corner and keeps the opposite corner where it was", () => {
    const next = resizeFootprint(fp(), "se", { x: 7, y: 8 }, free);
    expect(next).toMatchObject({ w: 3, d: 4, x: 5.5, y: 6 });
    close(cornerAt(next, "nw"), cornerAt(fp(), "nw"));
  });

  it("a side handle changes one dimension only", () => {
    const next = resizeFootprint(fp(), "e", { x: 9, y: 100 }, free);
    expect(next).toMatchObject({ w: 5, d: 2, y: 5 });
  });

  it("keeps the opposite corner fixed on a turned footprint", () => {
    const turned = fp({ w: 4, d: 2, rotation: 90 });
    const next = resizeFootprint(turned, "se", { x: 3, y: 8 }, free);
    expect(next.w).toBeCloseTo(5);
    expect(next.d).toBeCloseTo(3);
    close(cornerAt(next, "nw"), cornerAt(turned, "nw"));
  });

  it("snaps sizes to the grid step unless bypassed, and never below the minimum", () => {
    expect(resizeFootprint(fp(), "e", { x: 7.3, y: 5 }, snapped).w).toBe(3.5);
    expect(resizeFootprint(fp(), "e", { x: 3, y: 5 }, free).w).toBe(0.5);
  });

  it("shows side handles only when the side is long enough on screen", () => {
    expect(handlesFor(fp({ w: 2, d: 2 }), 10)).toEqual(["nw", "ne", "se", "sw"]);
    expect(handlesFor(fp({ w: 8, d: 2 }), 10)).toEqual(["nw", "ne", "se", "sw", "n", "s"]);
  });
});

describe("footprint rotation knob", () => {
  it("snaps to quarter turns", () => {
    expect(rotateFootprint(fp(), { x: 9, y: 5.4 }, false).rotation).toBe(90);
    expect(rotateFootprint(fp(), { x: 5.2, y: 9 }, false).rotation).toBe(180);
    expect(rotateFootprint(fp(), { x: 1, y: 5 }, false).rotation).toBe(270);
    expect(rotateFootprint(fp(), { x: 5, y: 1 }, false).rotation).toBe(0);
  });

  it("rotates freely (to the degree) when Shift is held", () => {
    const r = rotateFootprint(fp(), { x: 9, y: 5 - 4 * Math.tan(Math.PI / 18) }, true).rotation;
    expect(r).toBe(80);
  });

  it("keeps the centre and size", () => {
    expect(rotateFootprint(fp(), { x: 9, y: 5 }, false)).toMatchObject({ x: 5, y: 5, w: 2, d: 2 });
  });
});
