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

const corners = (r: ReturnType<Router["route"]>) => r?.points.map((p) => [p.x, p.y]);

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
    const route = r.network(spot(0, 0), spot(3, 14));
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
    expect(r.network(spot(0, 0), spot(10, 8))?.metres).toBe(18);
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
    expect(router(layout).network(spot(0, 0), spot(10, 0))?.metres).toBe(10);
    expect(router(layout).network(spot(10, 0), spot(0, 0))).toBeNull();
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
      expect(corners(r.network(spot(0, 0), spot(20, 20)))?.[2]).toEqual([0, 20]);
      expect(corners(r.network(spot(20, 20), spot(0, 0)))?.[2]).toEqual([0, 20]);
      expect(corners(r.network(spot(20, 0), spot(0, 20)))?.[2]).toEqual([0, 0]);
    }
  });

  it("leave out pieces that enter a no-go area", () => {
    const r = router(SQUARE(["ab", "bc", "ad", "dc"], true));
    expect(corners(r.network(spot(0, 0), spot(20, 20)))?.[2]).toEqual([20, 0]);
    expect(r.network(spot(0, 0), spot(0, 20))?.metres).toBe(60);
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
    expect(r.route(spot(0, 0), spot(6, 20, "upper"))?.metres).toBe(10 + 4 + 12);
  });

  it("do not join corners on different levels that share x and y", () => {
    expect(router(twoFloors(false)).route(spot(0, 0), spot(6, 20, "upper"))).toBeNull();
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
    expect(r.route(spot(0, 0), spot(4, 0, "upper"))?.metres).toBe(5);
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
  it("go round a wall, past its end, on the side with the smaller y", () => {
    // Wall x = 10 from y = -5 to 5, 0.2 m thick: corners 0.35 m clear of its ends.
    const r = router({
      walls: [
        {
          id: "w",
          points: [
            { x: 10, y: -5 },
            { x: 10, y: 5 },
          ],
          thickness: 0.2,
        },
      ],
    });
    const route = r.route(spot(0, 0), spot(20, 0));
    const turn = Math.sqrt(9.65 * 9.65 + 5.35 * 5.35);
    const via = route?.points[1];
    expect(route?.points).toHaveLength(3);
    expect(via?.x).toBeCloseTo(9.65, 9);
    expect(via?.y).toBeCloseTo(-5.35, 9);
    expect(route?.metres).toBeCloseTo(turn + Math.sqrt(10.35 * 10.35 + 5.35 * 5.35), 9);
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
    expect(r.route(spot(0, 0), spot(20, 0))?.metres).toBe(20);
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
