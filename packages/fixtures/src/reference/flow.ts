import { chain, constant, finite, PART, project, seconds, unbounded } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

/**
 * Ten parts at 1 s intervals, batches of 4, a 2 s delay, then split back into
 * 4 parts. Two batches complete (t=5 and t=9); two parts wait in the batch.
 */
export const batchSplit: ReferenceFixture = {
  id: "batch-split",
  title: "Batch and split accounting",
  kind: "deterministic",
  project: project(
    "batch split",
    {
      entityTypes: [...PART, { id: "tote", name: "Tote" }],
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(1),
          maxArrivals: 10,
        },
        { kind: "batch", id: "pack", name: "Batch", size: 4, outputEntityType: "tote" },
        { kind: "delay", id: "move", name: "Move", duration: constant(2), capacity: unbounded },
        { kind: "split", id: "unpack", name: "Split", count: 4, outputEntityType: "part" },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "pack", "move", "unpack", "exit"),
    },
    { horizon: seconds(20) },
  ),
  expected: {
    arrivals: 10,
    completions: 8,
    created: 10,
    consumed: 10,
    inSystemAtEnd: 2,
    entityTypes: {
      part: { completed: 8, meanCycleSeconds: 5, unfinished: 2 },
      tote: { completed: 0 },
    },
  },
};

/** Distance-based transport: 20 m at 2 m/s = 10 s, unbounded, arrivals every 5 s, [0, 30). */
export const transportDistance: ReferenceFixture = {
  id: "transport-distance",
  title: "Transport by distance",
  kind: "deterministic",
  project: project(
    "transport distance",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(5),
        },
        {
          kind: "transportLink",
          id: "conveyor",
          name: "Conveyor",
          travel: {
            kind: "distance",
            distance: { value: 20, unit: "m" },
            speed: { value: 2, unit: "m/s" },
          },
          capacity: unbounded,
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "conveyor", "exit"),
    },
    { horizon: seconds(30) },
  ),
  expected: {
    arrivals: 6,
    completions: 4,
    inSystemAtEnd: 2,
    objects: { conveyor: { meanOccupancy: 55 / 30, meanTimeInObjectSeconds: 10 } },
  },
};

/**
 * Move To along a drawn layout path: 3-4-5 then 10 m straight is 15 m, at 1.5 m/s
 * 10 s per trip. Arrivals every 5 s from t=0; trips end at 10, 15, 20, 25 s inside
 * the 30 s horizon, two parts are still moving at the end.
 */
export const transportPath: ReferenceFixture = {
  id: "transport-path",
  title: "Transport along a layout path",
  kind: "deterministic",
  project: project(
    "transport path",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(5),
        },
        {
          kind: "transportLink",
          id: "conveyor",
          name: "Conveyor",
          travel: { kind: "path", path: "belt_route", speed: { value: 1.5, unit: "m/s" } },
          capacity: unbounded,
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "conveyor", "exit"),
    },
    { horizon: seconds(30) },
  ),
  layout: {
    schemaVersion: 1,
    units: "m",
    paths: [
      {
        id: "belt_route",
        transportLink: "conveyor",
        points: [
          { x: 0, y: 0 },
          { x: 3, y: 4 },
          { x: 3, y: 14 },
        ],
      },
    ],
  },
  expected: {
    arrivals: 6,
    completions: 4,
    inSystemAtEnd: 2,
    objects: { conveyor: { meanOccupancy: 55 / 30, meanTimeInObjectSeconds: 10 } },
  },
};

/** Bounded transport: one carrier, 4 s per trip, arrivals every 2 s that wait at the source. */
export const transportBounded: ReferenceFixture = {
  id: "transport-bounded",
  title: "Transport with bounded capacity",
  kind: "deterministic",
  project: project(
    "transport bounded",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(2),
          whenBlocked: "pauseArrivals",
        },
        {
          kind: "transportLink",
          id: "cart",
          name: "Cart",
          travel: { kind: "time", time: constant(4) },
          capacity: finite(1),
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "cart", "exit"),
    },
    { horizon: seconds(20) },
  ),
  expected: { arrivals: 6, completions: 4, inSystemAtEnd: 2 },
};

/** Round robin alternates strictly; attribute routing sends blue parts to scrap. */
export const routing: ReferenceFixture = {
  id: "routing",
  title: "Round-robin and attribute routing",
  kind: "deterministic",
  project: project(
    "routing",
    {
      entityTypes: [
        { id: "part", name: "Part", attributes: { color: { type: "string", default: "red" } } },
      ],
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(1),
          maxArrivals: 10,
        },
        {
          kind: "router",
          id: "rr",
          name: "Alternate",
          rule: { kind: "roundRobin", to: ["red_line", "blue_line"] },
        },
        {
          kind: "delay",
          id: "red_line",
          name: "Red line",
          duration: constant(0.5),
          capacity: unbounded,
        },
        {
          kind: "source",
          id: "src_blue",
          name: "Blue arrivals",
          entityType: "part",
          interarrival: constant(1),
          maxArrivals: 3,
          assign: [{ attribute: "color", value: { kind: "fixed", value: "blue" } }],
        },
        {
          kind: "delay",
          id: "blue_line",
          name: "Blue line",
          duration: constant(0.5),
          capacity: unbounded,
        },
        {
          kind: "router",
          id: "by_color",
          name: "By colour",
          rule: {
            kind: "byAttribute",
            attribute: "color",
            cases: [{ equals: "blue", to: "scrap" }],
            default: "good",
          },
        },
        { kind: "sink", id: "good", name: "Good" },
        { kind: "sink", id: "scrap", name: "Scrap", disposition: "scrapped" },
      ],
      connections: [
        ...chain("src", "rr"),
        { id: "c_rr_red", from: "rr", to: "red_line" },
        { id: "c_rr_blue", from: "rr", to: "blue_line" },
        ...chain("red_line", "by_color"),
        ...chain("blue_line", "by_color"),
        ...chain("src_blue", "blue_line"),
        { id: "c_color_good", from: "by_color", to: "good" },
        { id: "c_color_scrap", from: "by_color", to: "scrap" },
      ],
    },
    { horizon: seconds(60) },
  ),
  expected: {
    arrivals: 13,
    completions: 10,
    scrapped: 3,
    objects: { red_line: { exited: 5 }, blue_line: { exited: 8 } },
  },
};
