import { RackStructure } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { rackFrame, rackPlan } from "../src/workspace/three/rack-geometry.ts";

const m = (value: number) => ({ value, unit: "m" as const });

describe("rack plan", () => {
  it("outlines each face either side of its aisle, with a line at every bay", () => {
    // Two aisles 3 m wide with 1 m faces: a pitch of 5 m, 10 m deep, 8 bays of 1.5 m = 12 m.
    const s = RackStructure.parse({
      kind: "rack",
      aisles: 2,
      bays: 8,
      levels: 4,
      bayWidth: m(1.5),
      levelHeight: m(1.5),
      aisleWidth: m(3),
      faceDepth: m(1),
    });
    const lines = rackPlan(s, rackFrame(s));
    const along = lines.filter(([, z0, , z1]) => z0 === z1).map(([, z]) => z);
    // Faces at z -5..-4 and -1..0 round aisle 1, 0..1 and 4..5 round aisle 2.
    expect([...new Set(along)].sort((a, b) => a - b)).toEqual([-5, -4, -1, 0, 1, 4, 5]);
    const across = lines.filter(([x0, , x1]) => x0 === x1);
    expect(across).toHaveLength(4 * 9);
    expect(across.slice(0, 9).map(([x]) => x)).toEqual([-6, -4.5, -3, -1.5, 0, 1.5, 3, 4.5, 6]);
  });

  it("draws floor lanes as deep as their loads", () => {
    const s = RackStructure.parse({
      kind: "floor",
      aisles: 1,
      lanes: 4,
      laneDepth: 3,
      stack: 2,
      laneWidth: m(1.4),
      aisleWidth: m(3.5),
      loadDepth: m(1.2),
    });
    const lines = rackPlan(s, rackFrame(s));
    const along = [...new Set(lines.filter(([, z0, , z1]) => z0 === z1).map(([, z]) => z))];
    // 3.5 m aisle between two 3.6 m blocks of lanes: 10.7 m deep in all.
    expect(along.map((z) => Math.round(z * 100) / 100).sort((a, b) => a - b)).toEqual([
      -5.35, -1.75, 1.75, 5.35,
    ]);
  });
});
