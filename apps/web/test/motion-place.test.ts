import { activeStays, MotionIndex, type MotionLog, MotionStore } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import type { Block, ModelDocument } from "../src/data/types.ts";
import { objectId } from "../src/data/types.ts";
import { defaultBlock } from "../src/state/document-ops.ts";
import {
  holders,
  type Poses,
  placeAt,
  poses,
  ROUTE_PITCH,
  SURFACE,
} from "../src/workspace/three/motion/place.ts";
import { vehiclePose, waysOf } from "../src/workspace/three/motion/vehicles.ts";

/**
 * The sample line with a Move To on a straight 10 m conveyor at 0.5 m/s between Cutting and
 * the buffer: travel takes 20 s.
 */
function lineDoc(): ModelDocument {
  const doc = sampleDocument();
  const link = objectId("link_conveyor");
  const block: Block = {
    id: link,
    kind: "transportLink",
    name: "Conveyor",
    speed: 0.5,
    capacity: { kind: "unbounded" },
    path: "p",
    assumptions: {},
  };
  return {
    ...doc,
    blocks: { ...doc.blocks, [link]: block },
    order: [...doc.order, link],
    layout: {
      ...doc.layout,
      footprints: {
        ...doc.layout.footprints,
        [objectId("proc_cutting")]: { x: 10, y: 9, w: 4, d: 3, rotation: 0 },
        [objectId("queue_buffer")]: { x: 20, y: 9, w: 3, d: 2.4, rotation: 0 },
      },
      paths: [
        {
          id: "p",
          name: "C",
          from: objectId("proc_cutting"),
          to: objectId("queue_buffer"),
          via: [],
          speed: 0.5,
        },
      ],
    },
  };
}

const OBJECTS = ["proc_cutting", "link_conveyor", "queue_buffer"];
const [CUT, LINK, BUF] = [0, 1, 2];

/** Stays as [entity, object, in, done, out]; -1 for not yet. */
function store(
  stays: readonly (readonly [number, number, number, number, number])[],
  nowMs: number,
) {
  const log: MotionLog = {
    fromMs: 0,
    toMs: nowMs,
    nowMs,
    complete: true,
    objects: OBJECTS as MotionLog["objects"],
    id: stays.map((_, i) => i),
    entity: stays.map((s) => s[0]),
    object: stays.map((s) => s[1]),
    inMs: stays.map((s) => s[2]),
    doneMs: stays.map((s) => s[3]),
    outMs: stays.map((s) => s[4]),
  };
  const st = new MotionStore();
  st.merge(log);
  return st;
}

function at(st: MotionStore, t: number): Poses {
  const out = poses(64);
  placeAt(
    new MotionIndex(st, 10_000),
    holders(lineDoc(), OBJECTS, new Map()),
    t,
    activeStays(64),
    out,
  );
  return out;
}

const pick = (p: Poses, entity: number) => {
  for (let i = 0; i < p.count; i++)
    if (p.entity[i] === entity) return { x: p.x[i] ?? 0, y: p.y[i] ?? 0, z: p.z[i] ?? 0 };
  return null;
};

describe("entity positions from the motion log", () => {
  // Part 0 is cut [0, 40 s), travels [40, 60 s), waits in the buffer from 60 s.
  // Part 1 travels [50, 70 s) but the buffer refuses it until 90 s: it waits at the belt's end.
  const line = store(
    [
      [0, CUT, 0, 40_000, 40_000],
      [0, LINK, 40_000, 60_000, 60_000],
      [1, LINK, 50_000, 70_000, 90_000],
      [0, BUF, 60_000, -1, -1],
      [1, BUF, 90_000, -1, -1],
    ],
    120_000,
  );

  it("moves along the path at the travel time the engine took, exactly", () => {
    const p = pick(at(line, 45_000), 0);
    // 5 s of 20 s: a quarter of the 10 m from (10, 9) to (20, 9).
    expect(p).toEqual({ x: 12.5, y: 9, z: SURFACE.conveyor });
    // At 40 s the cut has just finished: still on the machine's loading table (0.3 w before its centre).
    expect(pick(at(line, 40_000), 0)?.x).toBeCloseTo(10 - 4 * 0.3, 6);
  });

  it("accumulates behind a blocked part: the follower stops a pitch back", () => {
    const p = at(line, 59_000);
    const lead = pick(p, 0);
    const follow = pick(p, 1);
    expect(lead?.x).toBeCloseTo(19.5, 6); // 19 of 20 s
    expect(follow?.x).toBeCloseTo(14.5, 6); // 9 of 20 s: free, well behind
    const blocked = at(line, 85_000);
    expect(pick(blocked, 1)?.x).toBeCloseTo(20, 6); // done at 70 s, still on the belt's end
    expect(pick(blocked, 0)?.z).toBe(SURFACE.conveyor); // in the buffer
  });

  it("a follower never passes the part ahead on a route", () => {
    const jam = store(
      [
        [0, LINK, 0, 20_000, 50_000],
        [1, LINK, 1_000, 21_000, 51_000],
        [2, LINK, 2_000, 22_000, 52_000],
      ],
      60_000,
    );
    const p = at(jam, 30_000);
    const xs = [0, 1, 2].map((e) => pick(p, e)?.x ?? 0);
    expect(xs[0]).toBeCloseTo(20, 6);
    expect(xs[1]).toBeCloseTo(20 - ROUTE_PITCH, 6);
    expect(xs[2]).toBeCloseTo(20 - 2 * ROUTE_PITCH, 6);
  });

  it("gives the same picture for a time whatever was shown before (scrubbing)", () => {
    const fresh = at(line, 65_000);
    for (const before of [119_000, 0, 59_999, 65_000]) {
      at(line, before);
      expect(at(line, 65_000)).toEqual(fresh);
    }
  });

  it("queues fill the buffer in arrival order, front row first", () => {
    const st = store(
      Array.from({ length: 6 }, (_, e) => [e, BUF, 1_000 * (e + 1), -1, -1] as const),
      10_000,
    );
    const p = at(st, 9_000);
    const first = pick(p, 0);
    const last = pick(p, 5);
    expect(first && last && first.x > last.x).toBe(true); // the earliest is nearest the outfeed
    expect(p.count).toBe(6);
  });
});

describe("loads on fleet vehicles", () => {
  // Fleet "agvs" at home (0, 9); vehicle 1 drives Cutting (10, 9) to the buffer (20, 9) over
  // [0, 10 s) with parts 7 and 8 aboard; vehicle 2 stops halfway at 4 s, waiting for a zone.
  const fleet = objectId("agvs");
  const base = lineDoc();
  const doc: ModelDocument = {
    ...base,
    blocks: { ...base.blocks, [fleet]: defaultBlock("fleet", fleet, "AGVs") },
    layout: {
      ...base.layout,
      footprints: { ...base.layout.footprints, [fleet]: { x: 0, y: 9, w: 2, d: 2, rotation: 0 } },
    },
  };
  const log: MotionLog = {
    fromMs: 0,
    toMs: 20_000,
    nowMs: 20_000,
    complete: true,
    objects: ["agvs"] as MotionLog["objects"],
    id: [0, 1],
    entity: [7, 8],
    object: [0, 0],
    inMs: [0, 0],
    doneMs: [-1, -1],
    outMs: [-1, -1],
    unit: [1, 1],
    walks: {
      places: ["agvs", "proc_cutting", "queue_buffer"] as MotionLog["objects"],
      id: [0, 1],
      pool: [0, 0],
      from: [1, 1],
      to: [2, 2],
      startMs: [0, 0],
      endMs: [10_000, 4_000],
      fromShare: [0, 0],
      toShare: [1, 0.5],
      unit: [1, 2],
    },
  };
  const st = new MotionStore();
  st.merge(log);
  const ways = waysOf(doc);
  const ride = (f: string, unit: number, t: number) => vehiclePose(doc, st.walks, ways, f, unit, t);

  it("carries every load on its vehicle, stacked on the deck", () => {
    const out = poses(8);
    const hold = holders(doc, ["agvs"], new Map(), ride);
    placeAt(new MotionIndex(st, 10_000), hold, 5_000, activeStays(8), out);
    expect(pick(out, 7)).toEqual({ x: 15, y: 9, z: SURFACE.vehicle });
    expect(pick(out, 8)?.z).toBeCloseTo(SURFACE.vehicle + 0.36, 9);
  });

  it("drives a free-space vehicle the engine's way, not along a network it ignores", () => {
    // A network joins Cutting and the buffer the long way round, through y = 0. The engine
    // drives a free-space fleet straight across (model/fleet/routes.ts); so must the picture.
    const node = (id: string, x: number, y: number) => ({ id: id as never, x, y });
    const seg = (id: string, from: string, to: string) => ({
      id: id as never,
      kind: "path" as const,
      from: from as never,
      to: to as never,
      via: [],
      direction: "both" as const,
    });
    const detour: ModelDocument = {
      ...doc,
      // The conveyor's drawn path would join them straight; this layout has only the detour.
      layout: { ...doc.layout, paths: [] },
      space: {
        ...doc.space,
        networks: [
          {
            id: "aisles" as never,
            name: "Aisles",
            nodes: [node("a", 10, 9), node("b", 10, 0), node("c", 20, 0), node("d", 20, 9)],
            segments: [seg("ab", "a", "b"), seg("bc", "b", "c"), seg("cd", "c", "d")],
          },
        ],
      },
    };
    const pose = vehiclePose(detour, st.walks, waysOf(detour), "agvs", 1, 5_000);
    expect(pose).toMatchObject({ x: 15, y: 9 });
  });

  it("stands a vehicle stopped part-way, waiting, and one not yet driven at home", () => {
    expect(ride("agvs", 2, 6_000)).toMatchObject({ x: 15, y: 9, waiting: true });
    expect(ride("agvs", 1, 12_000)).toMatchObject({ x: 20, waiting: false });
    expect(ride("agvs", 3, 6_000)).toMatchObject({ x: 0, y: 9, waiting: false });
  });
});
