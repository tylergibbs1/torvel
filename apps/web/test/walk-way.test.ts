import { describe, expect, it } from "vitest";
import { along, wayOf } from "../src/workspace/three/motion/walk-way.ts";

describe("a walking unit's place on its way", () => {
  const u = wayOf([
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 40, z: 0 },
    { x: 60, y: 40, z: 0 },
    { x: 60, y: 0, z: 0 },
  ]);

  it("follows the corners at an even pace", () => {
    expect(along(u, 0)).toEqual({ x: 0, y: 0, z: 0 });
    expect(along(u, 20 / 140)).toEqual({ x: 0, y: 20, z: 0 });
    expect(along(u, 0.5)).toEqual({ x: 30, y: 40, z: 0 });
    expect(along(u, 1)).toEqual({ x: 60, y: 0, z: 0 });
  });

  it("climbs between levels on a lift or ramp", () => {
    const lift = wayOf([
      { x: 0, y: 0, z: 0 },
      { x: 3, y: 4, z: 0 },
      { x: 3, y: 4, z: 4 },
    ]);
    expect(along(lift, 7 / 9)).toEqual({ x: 3, y: 4, z: expect.closeTo(2, 9) });
  });

  it("stands at the start of a way with no length", () => {
    expect(
      along(
        wayOf([
          { x: 3, y: 4, z: 0 },
          { x: 3, y: 4, z: 0 },
        ]),
        0.5,
      ),
    ).toEqual({ x: 3, y: 4, z: 0 });
  });
});
