import type { ProjectInput } from "@torvel/contracts";
import { chain, constant, PART, project, seconds } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

// Conveyors (docs/simulation-semantics.md, "Conveyors"). Every time below is worked out by
// hand. Unless a fixture says otherwise belts run 1 m/s, so metres read as seconds, and items
// are 1 m long with a 1 m gap: a pitch of 2 m (2 s).

type ModelInput = NonNullable<ProjectInput["model"]>;
type Objects = ModelInput["objects"];

const mps = (value: number) => ({ value, unit: "m/s" }) as const;
const m = (value: number) => ({ value, unit: "m" }) as const;

const belt = (id: string, length: number, extra: object = {}) => ({
  kind: "conveyor" as const,
  id,
  name: id,
  length: m(length),
  speed: mps(1),
  itemLength: m(1),
  gap: m(1),
  ...extra,
});

const nonAccumulating = { belt: { kind: "nonAccumulating" } } as const;

const source = (id: string, every: number, count: number, extra: object = {}) => ({
  kind: "source" as const,
  id,
  name: id,
  entityType: "part",
  interarrival: constant(every),
  maxArrivals: count,
  ...extra,
});

const sink = (id: string) => ({ kind: "sink" as const, id, name: id });

const traced = (horizon: number) =>
  ({ horizon: seconds(horizon), trace: { kind: "bounded", maxEntries: 10_000 } }) as const;

/**
 * Parts every 3 s from 0 (four) onto a 10 m belt into a 6 s Pack. Fronts reach the end:
 * p0 at 10 (Pack takes it until 16); p1 at 13, but Pack is busy, so the whole belt stops at 13
 * with p2 at 7 and p3 at 4. At 16 p1 leaves and the belt restarts: p2 reaches the end at 19
 * and stops the belt (p3 at 7) until 22; p3 reaches it at 25 and leaves at 28. Pack finishes
 * at 16, 22, 28 and 34.
 */
const packLine = (name: string, extra: object): ProjectInput =>
  project(
    name,
    {
      entityTypes: PART,
      objects: [
        source("src", 3, 4),
        belt("belt", 10, extra),
        { kind: "processor", id: "pack", name: "Pack", processTime: constant(6) },
        sink("exit"),
      ] as Objects,
      connections: chain("src", "belt", "pack", "exit"),
    },
    traced(40),
  );

const conveyorNonAccumulating: ReferenceFixture = {
  id: "conveyor-non-accumulating",
  title: "A non-accumulating belt stops whole while its front item is blocked",
  kind: "deterministic",
  project: packLine("non-accumulating belt", nonAccumulating),
  expected: {
    completions: 4,
    objects: { belt: { entered: 4, exited: 4, meanTimeInObjectSeconds: (10 + 13 + 16 + 19) / 4 } },
    trace: {
      kinds: ["finish", "complete"],
      rows: [
        [10_000, "finish", "belt", 0],
        [13_000, "finish", "belt", 1],
        [16_000, "finish", "pack", 0],
        [16_000, "complete", "exit", 0],
        [19_000, "finish", "belt", 2],
        [22_000, "finish", "pack", 1],
        [22_000, "complete", "exit", 1],
        [25_000, "finish", "belt", 3],
        [28_000, "finish", "pack", 2],
        [28_000, "complete", "exit", 2],
        [34_000, "finish", "pack", 3],
        [34_000, "complete", "exit", 3],
      ],
    },
  },
};

/**
 * The same line on an accumulating belt: p1 stops at the end at 13 while the belt runs on.
 * p2 (at 7) closes up to one pitch behind it, 8 m, at 14; p3 (at 5) to 6 m at 15. When p1
 * leaves at 16 the queue moves as one: p2 reaches the end at 18 (a second sooner than on the
 * non-accumulating belt), p3 closes up again behind it and reaches the end at 24.
 */
const conveyorAccumulating: ReferenceFixture = {
  id: "conveyor-accumulating",
  title: "An accumulating belt keeps running and items close up one pitch apart",
  kind: "deterministic",
  project: packLine("accumulating belt", { belt: { kind: "accumulating" } }),
  expected: {
    completions: 4,
    objects: { belt: { entered: 4, exited: 4 } },
    trace: {
      kinds: ["finish", "complete"],
      rows: [
        [10_000, "finish", "belt", 0],
        [13_000, "finish", "belt", 1],
        [16_000, "finish", "pack", 0],
        [16_000, "complete", "exit", 0],
        [18_000, "finish", "belt", 2],
        [22_000, "finish", "pack", 1],
        [22_000, "complete", "exit", 1],
        [24_000, "finish", "belt", 3],
        [28_000, "finish", "pack", 2],
        [28_000, "complete", "exit", 2],
        [34_000, "finish", "pack", 3],
        [34_000, "complete", "exit", 3],
      ],
    },
  },
};

/**
 * A part every second into a 10 m accumulating belt in front of a Pack that takes 1,000 s.
 * The entry clears every pitch (2 s), so parts enter at 0, 2, 4, ...; p0 reaches Pack at 10.
 * p1 stops at the end at 12 and every later part closes up behind it: at 12 they stand at 10,
 * 8, 6, 4 and 2 m, so p6 enters at 12 and the belt is full: floor(10 / 2) + 1 = 6 parts.
 */
export const conveyorAccumulationSpacing: ReferenceFixture = {
  id: "conveyor-accumulation-spacing",
  title: "A blocked accumulating belt holds floor(length / pitch) + 1 items, one pitch apart",
  kind: "deterministic",
  project: project(
    "accumulation spacing",
    {
      entityTypes: PART,
      objects: [
        source("src", 1, 50, { whenBlocked: "pauseArrivals" }),
        belt("belt", 10),
        { kind: "processor", id: "pack", name: "Pack", processTime: constant(1000) },
        sink("exit"),
      ] as Objects,
      connections: chain("src", "belt", "pack", "exit"),
    },
    traced(60),
  ),
  expected: {
    objects: { belt: { entered: 7, exited: 1, finalOccupancy: 6 } },
    trace: {
      kinds: ["enter"],
      rows: [
        [0, "enter", "belt", 0],
        [2000, "enter", "belt", 1],
        [4000, "enter", "belt", 2],
        [6000, "enter", "belt", 3],
        [8000, "enter", "belt", 4],
        [10_000, "enter", "belt", 5],
        [12_000, "enter", "belt", 6],
      ],
    },
  },
};

/**
 * Two feeders into one 4 m main belt whose entry clears every 2 s. Feeder A (2 m) and B
 * (3 m, connected first) each get parts at 0, 1 and 2 s (pitch 1 m). Ids alternate A, B by
 * creation: a0 = 0, b0 = 1, a1 = 2, b1 = 3, a2 = 4, b2 = 5.
 * First come: a0 reaches the merge at 2 and enters. a1 and b0 both arrive at 3 and wait; the
 * tie goes to B, connected first, at 4. Then a1 (waiting since 3) beats b1 (since 5) at 6;
 * b1 (5) beats a2 (7) at 8; a2 (7) beats b2 (9) at 10; b2 enters at 12. Main takes 4 s.
 */
const mergeLine = (name: string, merge: object): ProjectInput =>
  project(
    name,
    {
      entityTypes: PART,
      objects: [
        source("src_a", 1, 3),
        source("src_b", 1, 3),
        belt("feed_a", 2, { gap: m(0.5), itemLength: m(0.5) }),
        belt("feed_b", 3, { gap: m(0.5), itemLength: m(0.5) }),
        belt("main", 4, { merge }),
        sink("exit"),
      ] as Objects,
      connections: [
        ...chain("src_a", "feed_a"),
        ...chain("src_b", "feed_b"),
        ...chain("feed_b", "main"),
        ...chain("feed_a", "main"),
        ...chain("main", "exit"),
      ],
    },
    traced(30),
  );

const completions = (rows: readonly (readonly [number, number])[]) => ({
  kinds: ["complete"] as const,
  rows: rows.map(([t, id]) => [t * 1000, "complete", "exit", id] as const),
});

export const conveyorMergeFirstCome: ReferenceFixture = {
  id: "conveyor-merge-first-come",
  title: "A merge lets in the longest wait first, ties to the input connected first",
  kind: "deterministic",
  project: mergeLine("merge first come", { kind: "firstCome" }),
  expected: {
    completions: 6,
    trace: completions([
      [6, 0],
      [8, 1],
      [10, 2],
      [12, 3],
      [14, 4],
      [16, 5],
    ]),
  },
};

/**
 * The same merge with A ranked first: a1 and a2 go before any waiting B part. a0 at 2, a1 at
 * 4, a2 (at the merge from 5) at 6, then b0 at 8, b1 at 10 and b2 at 12.
 */
const conveyorMergePriority: ReferenceFixture = {
  id: "conveyor-merge-priority",
  title: "A priority merge lets in the first-ranked input while it has an item waiting",
  kind: "deterministic",
  project: mergeLine("merge priority", { kind: "priority", order: ["feed_a", "feed_b"] }),
  expected: {
    completions: 6,
    trace: completions([
      [6, 0],
      [8, 2],
      [10, 4],
      [12, 1],
      [14, 3],
      [16, 5],
    ]),
  },
};

/** Seven parts round-robin over three docks: 3, 2 and 2. */
const conveyorDivertRoundRobin: ReferenceFixture = {
  id: "conveyor-divert-round-robin",
  title: "A round-robin divert cycles through its outputs item by item",
  kind: "deterministic",
  project: project(
    "divert round robin",
    {
      entityTypes: PART,
      objects: [
        source("src", 3, 7),
        belt("belt", 4, { divert: { kind: "roundRobin", to: ["d1", "d2", "d3"] } }),
        sink("d1"),
        sink("d2"),
        sink("d3"),
      ] as Objects,
      connections: [
        ...chain("src", "belt"),
        ...["d1", "d2", "d3"].flatMap((d) => chain("belt", d)),
      ],
    },
    { horizon: seconds(60) },
  ),
  expected: {
    completions: 7,
    objects: { d1: { entered: 3 }, d2: { entered: 2 }, d3: { entered: 2 } },
  },
};

const CASE: ModelInput["entityTypes"] = [
  {
    id: "case",
    name: "Case",
    attributes: {
      weight: { type: "number", default: 0 },
      dest: { type: "string", default: "" },
    },
  },
];

/** Cases from a table, one every 3 s, onto a 4 m belt. */
const tableLine = (
  name: string,
  columns: NonNullable<NonNullable<ProjectInput["model"]>["tables"]>[number]["columns"],
  rows: (number | string)[][],
  assign: object[],
  rest: { objects: object[]; connections: object[] },
): ProjectInput =>
  project(
    name,
    {
      entityTypes: CASE,
      tables: [{ id: "cases", name: "Cases", columns, rows }],
      objects: [
        {
          kind: "tableSource",
          id: "src",
          name: "Cases",
          entityType: "case",
          arrivals: { kind: "trace", table: "cases", at: "time", assign },
        },
        ...rest.objects,
      ] as Objects,
      connections: [...chain("src", "belt"), ...rest.connections] as ModelInput["connections"],
    },
    { horizon: seconds(60) },
  );

/** Weights 5, 12, 8, 20 and 15; over 10 kg go to the reject spur: 3 rejected, 2 on. */
export const conveyorDivertCondition: ReferenceFixture = {
  id: "conveyor-divert-condition",
  title: "A condition divert sends heavy cases down the reject spur",
  kind: "deterministic",
  project: tableLine(
    "divert condition",
    [
      { name: "time", type: "duration", unit: "s" },
      { name: "weight", type: "number" },
    ],
    [
      [0, 5],
      [3, 12],
      [6, 8],
      [9, 20],
      [12, 15],
    ],
    [{ attribute: "weight", column: "weight" }],
    {
      objects: [
        belt("belt", 4, {
          divert: {
            kind: "condition",
            cases: [{ when: "weight > 10", to: "spur" }],
            default: "on",
          },
        }),
        belt("spur", 2),
        sink("reject"),
        sink("on"),
      ],
      connections: [...chain("belt", "spur", "reject"), ...chain("belt", "on")],
    },
  ),
  expected: { completions: 5, objects: { reject: { entered: 3 }, on: { entered: 2 } } },
};

/**
 * Cases bound for dock_b, dock_a, dock_b and nowhere: the divert takes the first output from
 * which the named dock can be reached (spur_a reaches dock_a, spur_b reaches dock_b) and
 * sends the unknown one to `overflow`.
 */
const conveyorDivertDestination: ReferenceFixture = {
  id: "conveyor-divert-destination",
  title: "A destination divert takes the output that leads to the item's destination",
  kind: "deterministic",
  project: tableLine(
    "divert destination",
    [
      { name: "time", type: "duration", unit: "s" },
      { name: "dest", type: "string" },
    ],
    [
      [0, "dock_b"],
      [3, "dock_a"],
      [6, "dock_b"],
      [9, "nowhere"],
    ],
    [{ attribute: "dest", column: "dest" }],
    {
      objects: [
        belt("belt", 4, {
          divert: {
            kind: "destination",
            attribute: "dest",
            to: ["spur_a", "spur_b"],
            default: "overflow",
          },
        }),
        belt("spur_a", 2),
        belt("spur_b", 2),
        sink("dock_a"),
        sink("dock_b"),
        sink("overflow"),
      ],
      connections: [
        ...chain("belt", "spur_a", "dock_a"),
        ...chain("belt", "spur_b", "dock_b"),
        ...chain("belt", "overflow"),
      ],
    },
  ),
  expected: {
    completions: 4,
    objects: { dock_a: { entered: 1 }, dock_b: { entered: 2 }, overflow: { entered: 1 } },
  },
};

/**
 * A part every second (queued at the source) on a 2 m feeder into a turntable that turns
 * every item: 3 s turning with it, 3 s turning back. It takes items at 2, 8, 14, ..., each
 * leaving 3 s later onto a 2 m belt to the exit: leaves at 5 + 6k, exits at 7 + 6k. In an
 * hour 600 leave the turntable (3600 / 6) and 599 reach the exit.
 */
export const conveyorTurntableCycle: ReferenceFixture = {
  id: "conveyor-turntable-cycle",
  title: "A turntable caps the line at 3600 / (2 x turn time) items per hour",
  kind: "deterministic",
  project: project(
    "turntable cycle",
    {
      entityTypes: PART,
      objects: [
        source("src", 1, 100_000),
        belt("feed", 2, { gap: m(0.5), itemLength: m(0.5) }),
        {
          kind: "transfer",
          id: "turn",
          name: "Turntable",
          device: "turntable",
          passTime: seconds(1),
          turnTime: seconds(3),
        },
        belt("out", 2, { gap: m(0.5), itemLength: m(0.5) }),
        sink("exit"),
      ] as Objects,
      connections: chain("src", "feed", "turn", "out", "exit"),
    },
    { horizon: { value: 1, unit: "h" } },
  ),
  expected: { completions: 599, objects: { turn: { entered: 600, exited: 600 } } },
};

/**
 * Two parts (0 and 2 s) on a 10 m non-accumulating belt with a 3 s label station at 4 m. The
 * belt stops 4-7 for p0 (p1 at 2 m), then 9-12 for p1 (p0 at 6 m). p0 reaches the end at 16,
 * p1 at 18.
 */
const stationLine = (name: string, behaviour: object): ProjectInput =>
  project(
    name,
    {
      entityTypes: PART,
      objects: [
        source("src", 2, 2),
        belt("belt", 10, { belt: behaviour }),
        sink("exit"),
      ] as Objects,
      connections: chain("src", "belt", "exit"),
    },
    traced(30),
  );

const station = { name: "Label", position: m(4), time: constant(3) };

const conveyorStationStopsBelt: ReferenceFixture = {
  id: "conveyor-station-stops-belt",
  title: "A station on a non-accumulating belt stops the whole belt while it works",
  kind: "deterministic",
  project: stationLine("station stops belt", { kind: "nonAccumulating", stations: [station] }),
  expected: {
    completions: 2,
    trace: {
      kinds: ["start", "complete"],
      rows: [
        [4000, "start", "belt", 0],
        [9000, "start", "belt", 1],
        [16_000, "complete", "exit", 0],
        [18_000, "complete", "exit", 1],
      ],
    },
  },
};

/**
 * The same station on an accumulating belt, holding only its item: p0 is held 4-7 while p1
 * closes up to 2 m (at 4) and waits. p0 goes on and reaches the end at 13; p1 restarts at 7,
 * is held 9-12 and reaches the end at 18.
 */
const conveyorStationHoldsItem: ReferenceFixture = {
  id: "conveyor-station-holds-item",
  title: "A station on an accumulating belt holds only its item while the belt runs",
  kind: "deterministic",
  project: stationLine("station holds item", {
    kind: "accumulating",
    stations: [{ ...station, stop: "item" }],
  }),
  expected: {
    completions: 2,
    trace: {
      kinds: ["start", "complete"],
      rows: [
        [4000, "start", "belt", 0],
        [9000, "start", "belt", 1],
        [13_000, "complete", "exit", 0],
        [18_000, "complete", "exit", 1],
      ],
    },
  },
};

/**
 * A 6 m belt at 1 m/s (pitch 1 m) hands parts (0, 1, 2 s) to a 6 m belt at 0.5 m/s (12 s;
 * pitch 1 m is 2 s there). p0 crosses at 6 and exits at 18. p1 reaches the hand-over at 7 but
 * the slow belt's entry clears only at 8: it exits at 20. p2 closes up behind p1, restarts at
 * 8, waits from 9 and crosses at 10: it exits at 22.
 */
const conveyorSpeedChange: ReferenceFixture = {
  id: "conveyor-speed-change",
  title: "Belts in series change speed; the slower belt's pitch spaces the hand-over",
  kind: "deterministic",
  project: project(
    "speed change",
    {
      entityTypes: PART,
      objects: [
        source("src", 1, 3),
        belt("fast", 6, { gap: m(0.5), itemLength: m(0.5) }),
        belt("slow", 6, { gap: m(0.5), itemLength: m(0.5), speed: mps(0.5) }),
        sink("exit"),
      ] as Objects,
      connections: chain("src", "fast", "slow", "exit"),
    },
    traced(30),
  ),
  expected: {
    completions: 3,
    trace: completions([
      [18, 0],
      [20, 1],
      [22, 2],
    ]),
  },
};

export const CONVEYOR_FIXTURES: readonly ReferenceFixture[] = [
  conveyorNonAccumulating,
  conveyorAccumulating,
  conveyorAccumulationSpacing,
  conveyorMergeFirstCome,
  conveyorMergePriority,
  conveyorDivertRoundRobin,
  conveyorDivertCondition,
  conveyorDivertDestination,
  conveyorTurntableCycle,
  conveyorStationStopsBelt,
  conveyorStationHoldsItem,
  conveyorSpeedChange,
];
