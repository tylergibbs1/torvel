import { Layout, Project } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { compile, Router, spotOf } from "../src/index.ts";

const BOX = { width: 2, depth: 2, height: 1 };

const spot = (x: number, y: number, level?: string) =>
  spotOf({ x, y, rotation: 0, size: BOX, ...(level ? { level: level as never } : {}) });

const seg = (id: string, from: string, to: string, extra: object = {}) => ({
  id,
  kind: "path" as const,
  from,
  to,
  ...extra,
});

function router(input: object): Router {
  return new Router(Layout.parse({ schemaVersion: 2, units: "m", ...input }));
}

const corners = (r: ReturnType<Router["way"]>) => r?.points.map((p) => [p.x, p.y]);

describe("network routes", () => {
  it("measure hand-drawn graphs: 3-4-5 legs and corners in the middle of a segment", () => {
    // A(0,0) to B(3,4) is 5 m; B to C(3,14) through (3,9) is 10 m; a shortcut A to C
    // through (12,0) and (12,14) is 12 + 14 + 9 = 35 m, so the 15 m way wins.
    const r = router({
      networks: [
        {
          id: "n",
          name: "",
          nodes: [
            { id: "a", x: 0, y: 0 },
            { id: "b", x: 3, y: 4 },
            { id: "c", x: 3, y: 14 },
          ],
          segments: [
            seg("ab", "a", "b"),
            seg("bc", "b", "c", { via: [{ x: 3, y: 9 }] }),
            seg("ac", "a", "c", {
              via: [
                { x: 12, y: 0 },
                { x: 12, y: 14 },
              ],
            }),
          ],
        },
      ],
    });
    const route = r.way("networks", spot(0, 0), spot(3, 14));
    expect(route?.metres).toBe(15);
    expect(corners(route)).toEqual([
      [0, 0],
      [0, 0],
      [3, 4],
      [3, 9],
      [3, 14],
      [3, 14],
    ]);
  });

  it("join networks where their corners meet to the millimetre", () => {
    const r = router({
      networks: [
        {
          id: "one",
          name: "",
          nodes: [
            { id: "a", x: 0, y: 0 },
            { id: "b", x: 10, y: 0 },
          ],
          segments: [seg("s1", "a", "b")],
        },
        {
          id: "two",
          name: "",
          nodes: [
            { id: "a", x: 10.0004, y: 0 },
            { id: "b", x: 10, y: 8 },
          ],
          segments: [seg("s2", "a", "b")],
        },
      ],
    });
    expect(r.way("networks", spot(0, 0), spot(10, 8))?.metres).toBe(18);
  });

  it("keep one-way segments one way", () => {
    const layout = {
      networks: [
        {
          id: "n",
          name: "",
          nodes: [
            { id: "a", x: 0, y: 0 },
            { id: "b", x: 10, y: 0 },
          ],
          segments: [seg("ab", "a", "b", { direction: "forward" })],
        },
      ],
    };
    expect(router(layout).way("networks", spot(0, 0), spot(10, 0))?.metres).toBe(10);
    expect(router(layout).way("networks", spot(10, 0), spot(0, 0))).toBeNull();
  });

  const SQUARE = (order: string[], noGo = false) => ({
    networks: [
      {
        id: "n",
        name: "",
        nodes: [
          { id: "a", x: 0, y: 0 },
          { id: "b", x: 20, y: 0 },
          { id: "c", x: 20, y: 20 },
          { id: "d", x: 0, y: 20 },
        ],
        segments: order.map((s) => seg(s, s[0] as string, s[1] as string)),
      },
    ],
    areas: noGo
      ? [
          {
            id: "closed",
            name: "Closed",
            polygon: [
              { x: -1, y: 8 },
              { x: 1, y: 8 },
              { x: 1, y: 12 },
              { x: -1, y: 12 },
            ],
            rule: { kind: "noGo" as const },
          },
        ]
      : [],
  });

  it("break ties by smaller x, then y, whatever order the network was drawn in", () => {
    for (const order of [
      ["ab", "bc", "ad", "dc"],
      ["dc", "ad", "bc", "ab"],
    ]) {
      const r = router(SQUARE(order));
      expect(corners(r.way("networks", spot(0, 0), spot(20, 20)))?.[2]).toEqual([0, 20]);
      expect(corners(r.way("networks", spot(20, 20), spot(0, 0)))?.[2]).toEqual([0, 20]);
      expect(corners(r.way("networks", spot(20, 0), spot(0, 20)))?.[2]).toEqual([0, 0]);
    }
  });

  it("leave out pieces that enter a no-go area", () => {
    const r = router(SQUARE(["ab", "bc", "ad", "dc"], true));
    expect(corners(r.way("networks", spot(0, 0), spot(20, 20)))?.[2]).toEqual([20, 0]);
    expect(r.way("networks", spot(0, 0), spot(0, 20))?.metres).toBe(60);
  });
});

describe("levels", () => {
  const twoFloors = (withLift: boolean) => ({
    levels: [{ id: "upper", name: "Upper", elevation: 4 }],
    networks: [
      {
        id: "n",
        name: "",
        nodes: [
          { id: "a", x: 0, y: 0 },
          { id: "b", x: 6, y: 8 },
          { id: "c", x: 6, y: 8, level: "upper" },
          { id: "d", x: 6, y: 20, level: "upper" },
        ],
        segments: [
          seg("ab", "a", "b"),
          ...(withLift
            ? [
                {
                  id: "lift",
                  kind: "lift" as const,
                  from: "b",
                  to: "c",
                  speed: { value: 1, unit: "m/s" as const },
                },
              ]
            : []),
          seg("cd", "c", "d"),
        ],
      },
    ],
  });

  it("route across levels by lift, counting its rise", () => {
    const r = router(twoFloors(true));
    expect(r.way("walker", spot(0, 0), spot(6, 20, "upper"))?.metres).toBe(10 + 4 + 12);
  });

  it("do not join corners on different levels that share x and y", () => {
    expect(router(twoFloors(false)).way("walker", spot(0, 0), spot(6, 20, "upper"))).toBeNull();
  });

  it("measure a ramp along its slope", () => {
    // 3 m up over 4 m of floor: 5 m.
    const r = router({
      levels: [{ id: "upper", name: "Upper", elevation: 3 }],
      networks: [
        {
          id: "n",
          name: "",
          nodes: [
            { id: "a", x: 0, y: 0 },
            { id: "b", x: 4, y: 0, level: "upper" },
          ],
          segments: [seg("ramp", "a", "b")],
        },
      ],
    });
    expect(r.way("walker", spot(0, 0), spot(4, 0, "upper"))?.metres).toBe(5);
  });

  it("refuse a walking pool whose sites stand on unjoined levels", () => {
    const project = Project.parse({
      schemaVersion: 1,
      name: "levels",
      runSettings: { horizon: { value: 1, unit: "h" } },
      model: {
        entityTypes: [{ id: "part", name: "Part" }],
        objects: [
          {
            kind: "source",
            id: "src",
            name: "In",
            entityType: "part",
            interarrival: { kind: "constant", value: 60, unit: "s" },
          },
          {
            kind: "resourcePool",
            id: "op",
            name: "Op",
            capacity: 1,
            movement: { home: "op", speed: { value: 1, unit: "m/s" } },
          },
          {
            kind: "processor",
            id: "st",
            name: "St",
            processTime: { kind: "constant", value: 10, unit: "s" },
            resources: [{ pool: "op", quantity: 1 }],
          },
          { kind: "sink", id: "out", name: "Out" },
        ],
        connections: [
          { id: "c1", from: "src", to: "st" },
          { id: "c2", from: "st", to: "out" },
        ],
      },
    });
    const layout = Layout.parse({
      schemaVersion: 2,
      units: "m",
      ...twoFloors(false),
      objects: { op: { x: 0, y: 0, size: BOX }, st: { x: 6, y: 20, level: "upper", size: BOX } },
    });
    const result = compile(project, { layout });
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.issues.map((i) => i.code)).toContain("no_route");
  });
});

describe("free-space walks", () => {
  // Walls grow by half their thickness plus 0.25 m, square to their sides; walks may run along
  // the grown outline and turn at its corners. Every length below is worked out by hand.
  const wall = (id: string, thickness: number, ...pts: [number, number][]) => ({
    id,
    thickness,
    points: pts.map(([x, y]) => ({ x, y })),
  });
  const leg = (dx: number, dy: number) => Math.sqrt(dx * dx + dy * dy);

  it("go round one thick wall, along its end, on the side with the smaller y", () => {
    // Wall x = 10, y -5..5, 1 m thick: grown to x 9.25..10.75, y -5.75..5.75. Both ends are
    // equally far; the tie goes to the smaller y. 2 legs of (9.25, 5.75) and 1.5 m across.
    const r = router({ walls: [wall("w", 1, [10, -5], [10, 5])] });
    const route = r.way("walker", spot(0, 0), spot(20, 0));
    expect(corners(route)).toEqual([
      [0, 0],
      [9.25, -5.75],
      [10.75, -5.75],
      [20, 0],
    ]);
    expect(route?.metres).toBeCloseTo(2 * leg(9.25, 5.75) + 1.5, 9);
  });

  it("go through a doorway rather than round the wall", () => {
    // Wall x = 10 with a 2 m door at y -1..1, 0.2 m thick: the door is clear between
    // y -0.65 and 0.65. From (0, -10) to (20, -10): up to the door's lower corners and down,
    // 2 legs of (9.65, 9.35) plus 0.7 m, against 2 legs of (9.65, 10.35) round the far end.
    const r = router({
      walls: [wall("low", 0.2, [10, -20], [10, -1]), wall("high", 0.2, [10, 1], [10, 20])],
    });
    const route = r.way("walker", spot(0, -10), spot(20, -10));
    expect(corners(route)).toEqual([
      [0, -10],
      [9.65, -0.65],
      [10.35, -0.65],
      [20, -10],
    ]);
    expect(route?.metres).toBeCloseTo(2 * leg(9.65, 9.35) + 0.7, 9);
  });

  it("leave a U-shaped corridor by its open end", () => {
    // U of 0.2 m walls (0,10)-(0,0)-(10,0)-(10,10), from (5,5) inside to (5,-5) outside: out over
    // the left arm's end (the tie with the right goes to the smaller x), down its outside and
    // round the bottom corner. Legs (4.65, 5.35), 0.7 m, 10.7 m and (5.35, 4.65).
    const r = router({ walls: [wall("u", 0.2, [0, 10], [0, 0], [10, 0], [10, 10])] });
    const route = r.way("walker", spot(5, 5), spot(5, -5));
    expect(corners(route)).toEqual([
      [5, 5],
      [0.35, 10.35],
      [-0.35, 10.35],
      [-0.35, -0.35],
      [5, -5],
    ]);
    expect(route?.metres).toBeCloseTo(2 * leg(4.65, 5.35) + 0.7 + 10.7, 9);
  });

  it("start beside a wall without being shut in by its clearance", () => {
    // A machine 0.1 m from the wall's face is inside the grown outline; it may still walk away
    // on its own side, but not through the wall.
    const r = router({ walls: [wall("w", 0.2, [10, -5], [10, 5])] });
    expect(r.way("walker", spot(9.8, 0), spot(0, 0))?.metres).toBeCloseTo(9.8, 9);
    expect(r.way("walker", spot(9.8, 0), spot(20, 0))?.points.length).toBeGreaterThan(2);
  });

  it("walk straight when nothing is in the way", () => {
    const r = router({
      walls: [
        {
          id: "w",
          points: [
            { x: 10, y: 1 },
            { x: 10, y: 5 },
          ],
        },
      ],
    });
    expect(r.way("walker", spot(0, 0), spot(20, 0))?.metres).toBe(20);
  });
});

describe("old layouts", () => {
  it("turn each Move To path into a segment between two nodes", () => {
    const layout = Layout.parse({
      schemaVersion: 1,
      units: "m",
      paths: [
        {
          id: "belt",
          transportLink: "move",
          points: [
            { x: 0, y: 0 },
            { x: 3, y: 4 },
            { x: 3, y: 9 },
          ],
        },
      ],
    });
    expect(layout.schemaVersion).toBe(2);
    expect(layout.networks).toEqual([
      {
        id: "paths",
        name: "Paths",
        nodes: [
          { id: "belt_a", x: 0, y: 0 },
          { id: "belt_b", x: 3, y: 9 },
        ],
        segments: [
          {
            id: "belt",
            kind: "path",
            from: "belt_a",
            to: "belt_b",
            via: [{ x: 3, y: 4 }],
            direction: "both",
            transportLink: "move",
          },
        ],
      },
    ]);
  });
});
