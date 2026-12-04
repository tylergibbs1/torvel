import type { Movement } from "@torvel/contracts";
import { loadSample } from "@torvel/fixtures";
import { describe, expect, it } from "vitest";
import { filesToDocument } from "../../src/data/server/mapping/to-document.ts";
import { deleteObjects } from "../../src/state/document-ops.ts";
import { finish, move, press, release } from "../../src/workspace/movement/draw.ts";
import {
  addArea,
  addRoad,
  addSignal,
  addVehicles,
  addWalkers,
  type Edit,
  parseRef,
  refId,
  remove,
} from "../../src/workspace/movement/edit.ts";
import { hitMovement } from "../../src/workspace/movement/hit.ts";
import { readyRun, useMovement } from "../../src/workspace/movement/movement-store.ts";

const drawn = (e: Edit): Movement => {
  if (!e.ok) throw new Error(`edit refused: ${JSON.stringify(e.problem)}`);
  return e.movement;
};

const square = (x: number, y: number, s = 2): [number, number][] => [
  [x, y],
  [x + s, y],
  [x + s, y + s],
  [x, y + s],
];

describe("drawing pedestrians", () => {
  it("draws a room by gestures: a wall, an exit, then walkers routed to it", () => {
    let m: Movement = {};
    let draft = press("wall", { kind: "none" }, [0, 0], m, 0.5).draft;
    draft = press("wall", draft, [10, 0], m, 0.5).draft;
    draft = press("wall", draft, [10, 8], m, 0.5).draft;
    const wall = finish("wall", draft, m);
    m = drawn(wall.edit ?? { ok: false, problem: { kind: "twoPoints" } });
    expect(m.pedestrians?.walls).toEqual([
      [
        [0, 0],
        [10, 0],
        [10, 8],
      ],
    ]);
    expect(wall.select).toEqual({ kind: "wall", index: 0 });

    // Walkers need somewhere to go.
    const early = release(
      "walkers",
      move(press("walkers", { kind: "none" }, [1, 1], m, 0.5).draft, [3, 3]),
      m,
    );
    expect(early.edit).toEqual({ ok: false, problem: { kind: "needExit" } });

    const exit = release(
      "exit",
      move(press("exit", { kind: "none" }, [8, 6], m, 0.5).draft, [9.5, 7.5]),
      m,
    );
    m = drawn(exit.edit ?? { ok: false, problem: { kind: "twoPoints" } });
    expect(exit.select).toEqual({ kind: "area", id: "exit-1" });

    const walkers = release(
      "walkers",
      move(press("walkers", { kind: "none" }, [1, 1], m, 0.5).draft, [3, 3]),
      m,
    );
    m = drawn(walkers.edit ?? { ok: false, problem: { kind: "twoPoints" } });
    expect(m.pedestrians?.sources[0]?.route).toEqual(["exit-1"]);
  });

  it("a click with a box tool draws nothing", () => {
    const step = release("goal", press("goal", { kind: "none" }, [1, 1], {}, 0.5).draft, {});
    expect(step).toEqual({ draft: { kind: "none" } });
  });

  it("a service area gets a server inside it and a line leading to it", () => {
    const m = drawn(addArea({}, "service", square(10, 10, 4)));
    const area = m.pedestrians?.areas[0];
    expect(area?.kind).toBe("service");
    if (area?.kind !== "service") return;
    expect(area.servers).toEqual([[12, 12]]);
    expect(area.queue.head[0]).toBeLessThan(10);
  });

  it("removing an area drops the legs through it and the walkers it was the exit for", () => {
    let m = drawn(addArea({}, "exit", square(0, 0)));
    m = drawn(addArea(m, "goal", square(5, 5)));
    m = drawn(addWalkers(m, square(9, 9)));
    const src = m.pedestrians?.sources[0];
    if (!src) throw new Error("no walkers");
    m = drawn(
      // Route the walkers through the goal first.
      {
        ok: true,
        movement: {
          pedestrians: {
            ...(m.pedestrians as NonNullable<Movement["pedestrians"]>),
            sources: [{ ...src, route: ["goal-1", "exit-1"] }],
          },
        },
      },
    );
    expect(drawn(remove(m, { kind: "area", id: "goal-1" })).pedestrians?.sources[0]?.route).toEqual(
      ["exit-1"],
    );
    expect(drawn(remove(m, { kind: "area", id: "exit-1" })).pedestrians?.sources).toEqual([]);
  });

  it("erasing the last item leaves no pedestrian space", () => {
    const m = drawn(addArea({}, "goal", square(0, 0)));
    expect(drawn(remove(m, { kind: "area", id: "goal-1" }))).toEqual({});
  });
});

describe("drawing roads", () => {
  it("joins a road drawn from the end of another with a turn", () => {
    let m = drawn(
      addRoad({}, [
        [0, 0],
        [50, 0],
      ]),
    );
    m = drawn(
      addRoad(m, [
        [55, 0],
        [100, 0],
      ]),
    );
    expect(m.traffic?.turns).toEqual([{ from: "road-1", to: "road-2" }]);
    m = drawn(addVehicles(m, "road-1"));
    expect(m.traffic?.sources[0]?.routes[0]?.roads).toEqual(["road-1", "road-2"]);
  });

  it("a signal at a junction gives each approach its own phase; removing a road drops its phase", () => {
    let m = drawn(
      addRoad({}, [
        [0, 0],
        [48, 0],
      ]),
    );
    m = drawn(
      addRoad(m, [
        [50, 40],
        [50, 2],
      ]),
    );
    m = drawn(
      addRoad(m, [
        [52, 0],
        [100, 0],
      ]),
    );
    m = drawn(addSignal(m, "road-1"));
    const signal = m.traffic?.signals[0];
    expect(signal?.phases.map((p) => p.roads)).toEqual([["road-1"], ["road-2"]]);
    expect(m.traffic?.roads.filter((r) => r.end.kind === "signal").map((r) => r.id)).toEqual([
      "road-1",
      "road-2",
    ]);
    const after = drawn(remove(m, { kind: "road", id: "road-2" }));
    expect(after.traffic?.signals[0]?.phases.map((p) => p.roads)).toEqual([["road-1"]]);
    expect(after.traffic?.turns.some((t) => t.from === "road-2" || t.to === "road-2")).toBe(false);
  });

  it("the signal tool asks for a road when the click misses every road", () => {
    expect(press("signal", { kind: "none" }, [10, 10], {}, 0.5).edit).toEqual({
      ok: false,
      problem: { kind: "noRoad" },
    });
  });
});

describe("picking what is drawn", () => {
  it("finds the sample's turnstiles, walls and junction signal by position", () => {
    const shift = loadSample("shift-change").layout.movement ?? {};
    expect(hitMovement(shift, [18, 10], 0.3)).toEqual({ kind: "area", id: "turnstiles" });
    expect(hitMovement(shift, [26, 14], 0.3)).toEqual({ kind: "wall", index: 1 });
    expect(hitMovement(shift, [44, 34], 0.3)).toBeNull();
    const site = loadSample("site-entrance").layout.movement ?? {};
    expect(hitMovement(site, [94, 48.25], 0.5)).toEqual({ kind: "signal", id: "junction" });
    expect(hitMovement(site, [50, 49], 0.3)).toEqual({ kind: "road", id: "east-in" });
  });

  it("selection ids round-trip", () => {
    for (const ref of [
      { kind: "wall", index: 3 },
      { kind: "area", id: "turnstiles" },
      { kind: "signal", id: "junction" },
    ] as const)
      expect(parseRef(refId(ref))).toEqual(ref);
    expect(parseRef("proc_assembly")).toBeNull();
    expect(parseRef("mv:wall:-1")).toBeNull();
  });
});

describe("deleting the selection", () => {
  it("removes selected walls (by index, last first) and areas with the blocks", () => {
    const doc = filesToDocument(loadSample("shift-change"));
    const walls = doc.movement.pedestrians?.walls ?? [];
    const next = deleteObjects(doc, ["mv:wall:0", "mv:wall:2", "mv:area:lockers"]);
    expect(next.movement.pedestrians?.walls).toEqual([walls[1], ...walls.slice(3)]);
    expect(next.movement.pedestrians?.areas.some((a) => a.id === "lockers")).toBe(false);
    expect(next.blocks).toBe(doc.blocks);
  });
});

describe("playback", () => {
  it("plays at the chosen speed, stops at the end and plays again from the start", () => {
    // A run that ends at 10 s, five model seconds per real second.
    useMovement.setState({
      playback: { kind: "ready", result: {}, drawn: {}, endMs: 10_000, tMs: 0, playing: true },
      speed: 5,
    });
    useMovement.getState().tick(1000);
    expect(readyRun()?.tMs).toBe(5000);
    useMovement.getState().tick(2000);
    expect(readyRun()).toMatchObject({ tMs: 10_000, playing: false });
    useMovement.getState().setPlaying(true);
    expect(readyRun()).toMatchObject({ tMs: 0, playing: true });
    useMovement.getState().seek(4000);
    expect(readyRun()).toMatchObject({ tMs: 4000, playing: false });
  });
});
