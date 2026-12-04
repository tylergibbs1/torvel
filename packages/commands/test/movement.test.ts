import { describe, expect, it } from "vitest";
import { err, GUI, ok, session } from "./helpers.ts";

const room = {
  walls: [
    [
      [0, 0],
      [20, 0],
      [20, 10],
      [0, 10],
      [0, 0],
    ],
  ],
  areas: [
    {
      id: "door",
      kind: "exit",
      polygon: [
        [18, 4],
        [20, 4],
        [20, 6],
        [18, 6],
      ],
    },
  ],
  sources: [
    {
      id: "entry",
      polygon: [
        [1, 1],
        [4, 1],
        [4, 9],
        [1, 9],
      ],
      arrivals: { kind: "batch", count: 10 },
      route: ["door"],
    },
  ],
};

const road = {
  roads: [
    {
      id: "main",
      points: [
        [0, 20],
        [200, 20],
      ],
    },
  ],
  sources: [{ id: "cars", perHour: 600, routes: [{ roads: ["main"] }] }],
};

async function project() {
  const s = session();
  await ok(s, "project.new", { name: "Hall" }, GUI);
  return s;
}

describe("movement in the project", () => {
  it("is drawn with model.apply, undone in one step and run with movement.run", async () => {
    const s = await project();
    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [
        { op: "set_pedestrian_space", space: room },
        { op: "set_road_network", network: road },
      ],
    });
    const movement = s.requireDoc().files.layout.movement;
    expect(movement?.pedestrians?.areas[0]?.id).toBe("door");
    expect(movement?.traffic?.vehicleTypes.map((t) => t.id)).toEqual(["car", "truck"]);

    const out = await ok<{ pedestrians: { exited: number }; traffic: { entered: number } }>(
      s,
      "movement.run",
      { duration: { value: 2, unit: "min" }, track: { sampleMs: 1000 } },
    );
    expect(out.pedestrians.exited).toBe(10);
    expect(out.traffic.entered).toBeGreaterThan(5);

    await ok(s, "history.undo", { expectedRevision: s.revision });
    expect(s.requireDoc().files.layout.movement).toBeUndefined();
  });

  it("keeps a drawing that cannot run yet, and says what is missing when run", async () => {
    const s = await project();
    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "set_pedestrian_space", space: { ...room, areas: [], sources: [] } }],
    });
    const e = await err(s, "movement.run", { duration: { value: 1, unit: "min" } });
    expect(e.message).toBe("The pedestrian space cannot run yet: add an exit area to run.");
  });

  it("refuses a route through an area that does not exist, at the boundary", async () => {
    const s = await project();
    const e = await err(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [
        {
          op: "set_pedestrian_space",
          space: { ...room, sources: [{ ...room.sources[0], route: ["nowhere"] }] },
        },
      ],
    });
    expect(e.code).toBe("invalid_input");
  });
});

describe("movement samples", () => {
  it("shift change: both shifts pass, and the changing room is the crowded spot", async () => {
    const s = session();
    await ok(s, "sample.open", { name: "shift-change" });
    const out = await ok<{
      pedestrians: {
        spawned: number;
        exited: number;
        density: { peak: { perM2: number; x: number; y: number } };
        services: { id: string; served: number }[];
      };
    }>(s, "movement.run", { duration: { value: 20, unit: "min" } });
    const p = out.pedestrians;
    expect(p.exited).toBe(p.spawned);
    expect(p.services[0]?.served).toBeGreaterThan(90);
    // Both shifts change at the lockers (x 19 to 25) and pass its door (x 26, y 20 to 22).
    expect(p.density.peak.perM2).toBeGreaterThanOrEqual(2);
    expect(p.density.peak.x).toBeGreaterThan(18);
    expect(p.density.peak.x).toBeLessThan(28);
    expect(p.density.peak.y).toBeGreaterThan(15);
  });

  it("site entrance: the junction clears every cycle and trucks reach the yard", async () => {
    const s = session();
    await ok(s, "sample.open", { name: "site-entrance" });
    const out = await ok<{
      traffic: {
        entered: number;
        exited: number;
        onNetwork: number;
        roads: { id: string; spillbackS: number }[];
        stops: { id: string; served: number }[];
      };
    }>(s, "movement.run", { duration: { value: 2, unit: "h" }, seed: 3 });
    const t = out.traffic;
    expect(t.entered).toBe(t.exited + t.onNetwork);
    expect(t.roads.every((r) => r.spillbackS === 0)).toBe(true);
    expect(t.stops.find((x) => x.id === "yard")?.served).toBeGreaterThan(0);
  });
});
