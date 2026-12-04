import { SCENE_THEMES } from "@torvel/ui";
import { MeshBasicMaterial } from "three";
import { describe, expect, it } from "vitest";
import { floorPaint } from "../src/workspace/three/materials.ts";

// Aisle edge lines were lit clay: under the light theme's key light a light clay line on a
// light floor rendered almost white and the aisle, the route walking units take, vanished.
// Paint on the floor is unlit in the movement edge colour, which stands apart from the ground.
describe("floor paint", () => {
  for (const [name, theme] of Object.entries(SCENE_THEMES)) {
    it(`${name}: is unlit and painted in the edge colour, whatever the lighting`, () => {
      const m = floorPaint(theme);
      expect(m).toBeInstanceOf(MeshBasicMaterial);
      expect(`#${m.color.getHexString()}`).toBe(theme.movement.roadEdge);
      expect(floorPaint(theme)).toBe(m);
    });
  }
});
