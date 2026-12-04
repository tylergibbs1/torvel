import { DetMath, type LayoutInput, type ProjectInput } from "@torvel/contracts";
import { chain, constant, PART, project, seconds } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

// Storage and lifting (docs/simulation-semantics.md, "Storage and lifting"). Every time below is
// worked out by hand. Speeds are chosen so metres read as seconds where possible.

type ModelInput = NonNullable<ProjectInput["model"]>;
type Objects = ModelInput["objects"];

const m = (value: number) => ({ value, unit: "m" }) as const;
const mps = (value: number) => ({ value, unit: "m/s" }) as const;
const TRACE = { kind: "bounded", maxEntries: 1000 } as const;
const traced = (horizon: number) => ({ horizon: seconds(horizon), trace: TRACE }) as const;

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

/** One aisle, `bays` bays of 2 m, `levels` levels of 2 m; trips at 1 m/s each way. */
const smallRack = (bays: number, levels: number, extra: object = {}) => ({
  kind: "rack" as const,
  id: "rack",
  name: "Rack",
  structure: {
    kind: "rack",
    aisles: 1,
    bays,
    levels,
    bayWidth: m(2),
    levelHeight: m(2),
    aisleWidth: m(3),
    faceDepth: m(1),
  },
  handling: { horizontal: mps(1), vertical: mps(1) },
  ...extra,
});

/**
 * One aisle, two bays, two levels: slots in address order (bay, level, side) are b1l1 L/R at
 * y = 1 m, b1l2 L/R at y = 1, z = 2, b2l1 L/R at y = 3 and b2l2 L/R at y = 3, z = 2. With
 * simultaneous motion the trips are max(y, z) = 1, 1, 2, 2, 3, 3, 3, 3 s. Parts at 0, 1, 2, 3
 * take the nearest free slots 0, 1, 2, 3 (reserved on entry). One unit, 1 s handling:
 * p0 is stored at 0 + 1 + 1 = 2 (back at 3); p1 at 3 + 1 + 1 = 5 (back 6); p2 at 6 + 2 + 1 = 9
 * (back 11); p3 at 11 + 2 + 1 = 14 (back 16). A 100 s dwell makes them ready at 102, 105, 109
 * and 114. Retrievals take trip + 1 + trip: p0 102 to 105; at 105 p1 is ready (its ready event
 * was scheduled first) and goes 105 to 108; p2 109 to 114; p3, ready at 114, 114 to 119.
 */
const putAwayNearest: ReferenceFixture = {
  id: "storage-put-away-nearest",
  title: "Nearest put-away, and retrievals that include vertical travel (simultaneous axes)",
  kind: "deterministic",
  project: project(
    "rack nearest simultaneous",
    {
      entityTypes: PART,
      objects: [
        source("src", 1, 4),
        smallRack(2, 2, {
          handling: { horizontal: mps(1), vertical: mps(1), handleTime: seconds(1) },
          dwell: constant(100),
        }),
        sink("exit"),
      ] as Objects,
      connections: chain("src", "rack", "exit"),
    },
    traced(200),
  ),
  expected: {
    completions: 4,
    objects: {
      rack: { entered: 4, exited: 4, meanTimeInObjectSeconds: (105 + 107 + 112 + 116) / 4 },
    },
    trace: {
      kinds: ["finish"],
      rows: [
        [105_000, "finish", "rack", 0],
        [108_000, "finish", "rack", 1],
        [114_000, "finish", "rack", 2],
        [119_000, "finish", "rack", 3],
      ],
    },
  },
};

/**
 * The same rack with sequential motion: trips are y + z = 1, 1, 3, 3, 3, 3, 5, 5 s, so p2 takes
 * slot 2 (trip 3, ahead of slot 4 by address) and p3 slot 3. p2 is stored at 6 + 3 + 1 = 10
 * (back 13), p3 at 13 + 3 + 1 = 17 (back 20); ready at 110 and 117. Retrievals: p0 102-105, p1
 * 105-108, p2 110-117, p3 117-124.
 */
const putAwaySequential: ReferenceFixture = {
  id: "storage-retrieval-sequential",
  title: "Sequential motion adds horizontal and vertical travel",
  kind: "deterministic",
  project: project(
    "rack nearest sequential",
    {
      entityTypes: PART,
      objects: [
        source("src", 1, 4),
        smallRack(2, 2, {
          handling: {
            horizontal: mps(1),
            vertical: mps(1),
            motion: "sequential",
            handleTime: seconds(1),
          },
          dwell: constant(100),
        }),
        sink("exit"),
      ] as Objects,
      connections: chain("src", "rack", "exit"),
    },
    traced(200),
  ),
  expected: {
    completions: 4,
    trace: {
      kinds: ["finish"],
      rows: [
        [105_000, "finish", "rack", 0],
        [108_000, "finish", "rack", 1],
        [117_000, "finish", "rack", 2],
        [124_000, "finish", "rack", 3],
      ],
    },
  },
};

const CLASSED: ModelInput["entityTypes"] = [
  { id: "part", name: "Part", attributes: { cls: { type: "string", default: "C" } } },
];

/**
 * ABC put-away on one aisle of four bays, one level: slots b1 L/R, b2 L/R, b3 L/R, b4 L/R with
 * trips 1, 1, 3, 3, 5, 5, 7, 7 s. Shares A 0.25, B 0.25, C 0.5 of 8 slots: A = {0, 1},
 * B = {2, 3}, C = {4..7}. Loads at 0..4 s of classes C, A, B, A, A take slots 4 (nearest C),
 * 0, 2, 1, and 3 (A is full, so the nearest free slot anywhere). No handling time: stored at
 * 5 (back 10), 11 (back 12), 15 (back 18), 19 (back 20), 23 (back 26); a 30 s dwell makes them
 * ready at 35, 41, 45, 49, 53. FIFO retrievals: p0 35-45; at 45 p1 (stored 11) beats p2 (15):
 * 45-47; p2 47-53; at 53 p3 (19) beats p4 (23): 53-55; p4 55-61.
 */
const putAwayClass: ReferenceFixture = {
  id: "storage-put-away-class",
  title: "Class-based (ABC) put-away gives the nearest slots to class A, then falls back",
  kind: "deterministic",
  project: project(
    "rack abc",
    {
      entityTypes: CLASSED,
      tables: [
        {
          id: "loads",
          name: "Loads",
          columns: [
            { name: "at", type: "duration", unit: "s" },
            { name: "cls", type: "string" },
          ],
          rows: [
            [0, "C"],
            [1, "A"],
            [2, "B"],
            [3, "A"],
            [4, "A"],
          ],
        },
      ],
      objects: [
        {
          kind: "tableSource",
          id: "src",
          name: "Loads",
          entityType: "part",
          arrivals: {
            kind: "trace",
            table: "loads",
            at: "at",
            assign: [{ attribute: "cls", column: "cls" }],
          },
        },
        smallRack(4, 1, {
          putAway: {
            kind: "class",
            attribute: "cls",
            classes: [
              { value: "A", share: 0.25 },
              { value: "B", share: 0.25 },
              { value: "C", share: 0.5 },
            ],
          },
          dwell: constant(30),
        }),
        sink("exit"),
      ] as Objects,
      connections: chain("src", "rack", "exit"),
    },
    traced(100),
  ),
  expected: {
    completions: 5,
    trace: {
      kinds: ["finish"],
      rows: [
        [45_000, "finish", "rack", 0],
        [47_000, "finish", "rack", 1],
        [53_000, "finish", "rack", 2],
        [55_000, "finish", "rack", 3],
        [61_000, "finish", "rack", 4],
      ],
    },
  },
};

/**
 * LIFO picking. Two bays, one level: trips 1, 1, 3, 3 s, no handling time; a 20 s dwell; a
 * Pack of 10 s behind the rack. Stored: p0 at 1 (back 2), p1 at 3 (back 4), p2 at 7 (back 10),
 * p3 at 13 (back 16); ready at 21, 23, 27, 33. p0 21-23 to Pack (23-33); p1 23-25 waits at the
 * I/O point. At 33 Pack takes p1 (33-43); p2 and p3 are ready, LIFO takes p3 (stored last):
 * 33-39; Pack takes it at 43 (43-53); p2 43-49, Pack 53-63.
 */
const pickLifo: ReferenceFixture = {
  id: "storage-pick-lifo",
  title: "LIFO picking takes the load stored last among those ready",
  kind: "deterministic",
  project: project(
    "rack lifo",
    {
      entityTypes: PART,
      objects: [
        source("src", 1, 4),
        smallRack(2, 1, { pick: { kind: "lifo" }, dwell: constant(20) }),
        { kind: "processor", id: "pack", name: "Pack", processTime: constant(10) },
        sink("exit"),
      ] as Objects,
      connections: chain("src", "rack", "pack", "exit"),
    },
    traced(100),
  ),
  expected: {
    completions: 4,
    trace: {
      kinds: ["complete"],
      rows: [
        [33_000, "complete", "exit", 0],
        [43_000, "complete", "exit", 1],
        [53_000, "complete", "exit", 3],
        [63_000, "complete", "exit", 2],
      ],
    },
  },
};

// ---------------------------------------------------------------- order picking

const ORDERS: ModelInput["entityTypes"] = [
  { id: "part", name: "Order", attributes: { order: { type: "string", default: "" } } },
];

/**
 * Four aisles 4 m apart (2 m aisle, two 1 m faces), ten 1 m bays: aisle x = 0, 4, 8, 12 and
 * length L = 10. One order with lines at aisle 1 bays 2, 4, 6 (y 1.5, 3.5, 5.5), aisle 3 bay 5
 * (y 4.5) and aisle 4 bay 8 (y 7.5); picker at 1 m/s from the front of aisle 1.
 * - S-shape: three aisles, odd: 2L + 2 × 7.5 + 2 × 12 = 59 m.
 * - Largest gap: aisles 1 and 4 end to end, 2L; aisle 3's gaps are 4.5 (front) and 5.5 (back),
 *   so 2 × (10 - 5.5) = 9; plus 2 × 12: 53 m.
 * - Nearest neighbour: 1.5 + 2 + 2, then (1, 5.5) to (3, 4.5) 8 + 10 = 18, to (4, 7.5)
 *   4 + 8 = 12, home 12 + 7.5 = 19.5: 55 m.
 * - The optimum over every visit order (packages/fixtures/test/storage.test.ts): 49 m.
 */
const tour = (routing: string, expectSeconds: number, pickTime = 0): ReferenceFixture => ({
  id: `storage-tour-${routing.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`,
  title: `A ${routing} picking tour walks its hand-worked length`,
  kind: "deterministic",
  project: project(
    `tour ${routing}`,
    {
      entityTypes: ORDERS,
      tables: [
        {
          id: "lines",
          name: "Order lines",
          columns: [
            { name: "order", type: "string" },
            { name: "aisle", type: "number" },
            { name: "bay", type: "number" },
          ],
          rows: [
            ["o1", 1, 2],
            ["o1", 1, 4],
            ["o1", 1, 6],
            ["o1", 3, 5],
            ["o1", 4, 8],
          ],
        },
      ],
      objects: [
        source("src", 1000, 1, {
          assign: [{ attribute: "order", value: { kind: "fixed", value: "o1" } }],
        }),
        {
          kind: "rack",
          id: "rack",
          name: "Shelves",
          structure: {
            kind: "rack",
            aisles: 4,
            bays: 10,
            levels: 1,
            bayWidth: m(1),
            levelHeight: m(1),
            aisleWidth: m(2),
            faceDepth: m(1),
          },
          handling: { horizontal: mps(1), vertical: mps(1) },
        },
        {
          kind: "pickTour",
          id: "pick",
          name: "Pick",
          rack: "rack",
          orderAttribute: "order",
          lines: { table: "lines", order: "order", aisle: "aisle", bay: "bay" },
          routing,
          speed: mps(1),
          pickTime: seconds(pickTime),
        },
        sink("exit"),
        source("stock", 1000, 1),
      ] as Objects,
      connections: [...chain("src", "pick", "exit"), ...chain("stock", "rack", "exit")],
    },
    traced(200),
  ),
  expected: {
    // The one stock load passes through the rack's nearest slot (y = 0.5 m): two round trips of 1 s.
    trace: {
      kinds: ["finish"],
      rows: [
        [2000, "finish", "rack", 1],
        [expectSeconds * 1000, "finish", "pick", 0],
      ],
    },
  },
});

/**
 * Double-deep slots, FIFO, one unit, 1 s handling, simultaneous axes at 1 m/s. One aisle, two
 * bays, one level: slots b1 L/R at y = 1 (trips 1 s) and b2 L/R at y = 3 (3 s), two loads deep.
 * Parts at 0, 1, 2, 3 take slots 0, 0, 1, 1 (p0 behind p1, p2 behind p3). One job per slot:
 * p0 stored 2 (back 3), p1 5 (6), p2 8 (9), p3 11 (12). A 20 s dwell: ready 22, 25, 28, 31.
 *
 * `relocate`: at 22 FIFO wants p0, behind p1. p1 goes to the nearest free slot by move time,
 * slot 2 (2 m along the aisle, 2 s; slot 1 is full, slot 3 ties and loses on address): trip
 * 22-23, pick p1 23-24, move 24-26, set down 26-27, back 27-29, take p0 29-30, trip back 30-31.
 * At 31 the oldest ready load is p1 (it keeps its storage time), now in slot 2: 31-38. At 38
 * p2, behind p3: p3 goes to slot 0 (no travel), 38-39, 39-40, 40-41, take p2 41-42, back 42-43.
 * p3 from slot 0: 43-46.
 *
 * `wait`: only front loads go. At 25 p1 (front of slot 0) 25-28, then p0 28-31; p3 is ready at
 * 31, 31-34, then p2 34-37.
 */
const blocked = (rule: "relocate" | "wait", rows: readonly (readonly [number, number])[]) => ({
  id: `storage-blocked-${rule}`,
  title:
    rule === "relocate"
      ? "FIFO in double-deep slots relocates the loads in front of the one it wants"
      : "FIFO in double-deep slots takes only front loads",
  kind: "deterministic" as const,
  project: project(
    `blocked ${rule}`,
    {
      entityTypes: PART,
      objects: [
        source("src", 1, 4),
        {
          ...smallRack(2, 1, {
            handling: { horizontal: mps(1), vertical: mps(1), handleTime: seconds(1) },
            dwell: constant(20),
            blocked: rule,
          }),
          structure: {
            kind: "rack",
            aisles: 1,
            bays: 2,
            levels: 1,
            deep: "double",
            bayWidth: m(2),
            levelHeight: m(2),
            aisleWidth: m(3),
            faceDepth: m(1),
          },
        },
        sink("exit"),
      ] as Objects,
      connections: chain("src", "rack", "exit"),
    },
    traced(100),
  ),
  expected: {
    completions: 4,
    trace: {
      kinds: ["finish" as const],
      rows: rows.map(([s, e]) => [s * 1000, "finish" as const, "rack", e] as const),
    },
  },
});

// ---------------------------------------------------------------- cranes and lifts

const BOX = { width: 2, depth: 2, height: 1 };
type FloorInput = Extract<LayoutInput, { schemaVersion: 2 }>;
const floor = (objects: FloorInput["objects"], extra: Partial<FloorInput> = {}): FloorInput => ({
  schemaVersion: 2,
  units: "m",
  objects,
  ...extra,
});

const crane = (extra: object) => ({
  kind: "crane" as const,
  id: "crane",
  name: "Crane",
  bridge: mps(1),
  trolley: mps(0.5),
  hoist: mps(0.5),
  lift: m(2),
  ...extra,
});

/**
 * One crane over a 20 × 10 m rectangle centred at (10, 5), so its frame is the floor's. From
 * (0, 0) to the pickup at (4, 2): bridge 4 s, trolley 2 / 0.5 = 4 s; hoist 2 m down and up at
 * 0.5 m/s, 8 s; to the drop at (16, 8): bridge 12 s, trolley 12 s; hoist 8 s.
 * Simultaneous: 4 + 8 + 12 + 8 = 32 s. The second part (at 10 s) waits; from (16, 8) back to
 * the pickup 12 s, 8, 12, 8: done at 72 s.
 */
const craneLayout = floor({
  crane: { x: 10, y: 5, size: { width: 20, depth: 10, height: 6 } },
  src: { x: 4, y: 2, size: BOX },
  exit: { x: 16, y: 8, size: BOX },
});

const craneCycle = (motion: "simultaneous" | "sequential", ends: [number, number]) => ({
  id: `storage-crane-${motion}`,
  title: `A bridge crane cycle with ${motion} bridge and trolley travel`,
  kind: "deterministic" as const,
  project: project(
    `crane ${motion}`,
    {
      entityTypes: PART,
      objects: [source("src", 10, 2), crane({ motion }), sink("exit")] as Objects,
      connections: chain("src", "crane", "exit"),
    },
    traced(200),
  ),
  layout: craneLayout,
  expected: {
    completions: 2,
    trace: {
      kinds: ["finish" as const],
      rows: [
        [ends[0] * 1000, "finish" as const, "crane", 0],
        [ends[1] * 1000, "finish" as const, "crane", 1],
      ] as const,
    },
  },
});

/**
 * Sequential: bridge then trolley. To the pickup 4 + 4 = 8, hoist 8 (16), to the drop 12 + 12
 * (40), hoist 8: 48 s. The second part from the drop: 24 (72), hoist (80), 24 (104), hoist: 112 s.
 */
const craneSimultaneous: ReferenceFixture = craneCycle("simultaneous", [32, 72]);
const craneSequential: ReferenceFixture = craneCycle("sequential", [48, 112]);

/** A gantry crane runs on floor rails with legs, and moves exactly as the overhead one. */
const gantry: ReferenceFixture = {
  ...craneCycle("simultaneous", [32, 72]),
  id: "storage-crane-gantry",
  title: "A gantry crane moves as an overhead bridge crane does",
  project: project(
    "crane gantry",
    {
      entityTypes: PART,
      objects: [source("src", 10, 2), crane({ support: "gantry" }), sink("exit")] as Objects,
      connections: chain("src", "crane", "exit"),
    },
    traced(200),
  ),
};

/**
 * A jib whose mast stands at (10, 10) in a 20 × 20 m rectangle: it reaches 10 m and its hook
 * starts 5 m out along its x axis (0°). The pickup at (16, 10) is 6 m out at 0°; the drop at
 * (10, 18) 8 m out at 90°. Slew 10°/s, hoist 2 m down and up at 0.5 m/s (8 s a pick or drop).
 *
 * Trolley at 1 m/s, simultaneous: to the pickup max(0, 1) = 1 s, hoist (9), to the drop
 * max(9, 2) = 9 (18), hoist: 26 s. The second part (at 10 s) waits; back to the pickup 9 (35),
 * hoist (43), to the drop 9 (52), hoist: 60 s. Sequential: 1, 9, +11 = 20, 28; then 11 (39), 47,
 * 58, 66 s.
 *
 * Luffing a 10 m boom at 5°/s: the hook r out hangs from a boom acos(r / 10) above horizontal,
 * 60° at 5 m, 53.130102° at 6 m, 36.869898° at 8 m. To the pickup max(0, 6.869898 / 5 =
 * 1.373980 s) = 1.374 s, hoist (9.374), to the drop max(9, 16.260205 / 5 = 3.252041) = 9
 * (18.374), hoist: 26.374 s; the second part 35.374, 43.374, 52.374, 60.374 s.
 */
const jibCycle = (
  name: string,
  extra: object,
  ends: readonly [number, number],
): ReferenceFixture => ({
  id: `storage-jib-${name}`,
  title: `A jib crane cycle: ${name.replace("-", ", ")}`,
  kind: "deterministic",
  project: project(
    `jib ${name}`,
    {
      entityTypes: PART,
      objects: [
        source("src", 10, 2),
        {
          kind: "jib",
          id: "jib",
          name: "Jib",
          slew: { value: 10, unit: "deg/s" },
          reach: { kind: "trolley", speed: mps(1) },
          hoist: mps(0.5),
          lift: m(2),
          ...extra,
        },
        sink("exit"),
      ] as Objects,
      connections: chain("src", "jib", "exit"),
    },
    traced(200),
  ),
  layout: floor({
    jib: { x: 10, y: 10, size: { width: 20, depth: 20, height: 6 } },
    src: { x: 16, y: 10, size: BOX },
    exit: { x: 10, y: 18, size: BOX },
  }),
  expected: {
    completions: 2,
    trace: {
      kinds: ["finish"],
      rows: [
        [ends[0], "finish", "jib", 0],
        [ends[1], "finish", "jib", 1],
      ],
    },
  },
});

/**
 * The simultaneous cycle with the crane turned `deg` about its centre (10, 5) and the source and
 * exit turned with it, so in the crane's own frame the pickup is still (4, 2) and the drop
 * (16, 8): the same 32 and 72 s. Places are turned with DetMath, so they carry the same bits on
 * every runtime; the times are whole seconds whatever the last bit of a place.
 */
const craneTurned = (deg: number): ReferenceFixture => {
  const turn = (x: number, y: number) => {
    const c = DetMath.cosDeg(deg);
    const s = DetMath.sinDeg(deg);
    const [dx, dy] = [x - 10, y - 5];
    return { x: 10 + dx * c - dy * s, y: 5 + dx * s + dy * c };
  };
  return {
    ...craneCycle("simultaneous", [32, 72]),
    id: `storage-crane-turned-${deg}`,
    title: `A bridge crane placed at ${deg}° serves the same places in its own frame`,
    layout: floor({
      crane: { x: 10, y: 5, rotation: deg, size: { width: 20, depth: 10, height: 6 } },
      src: { ...turn(4, 2), size: BOX },
      exit: { ...turn(16, 8), size: BOX },
    }),
  };
};

/**
 * Two cranes on a 40 m runway (x = u), clearance 4 m, bridge 1 m/s, trolley 10 m/s, hook 1 m
 * at 1 m/s (2 s per pick or drop). Pickups A at u = 30 and B at u = 6, the drop at u = 20, all
 * at v = 5. Crane 1 starts at u = 0, crane 2 at u = 40.
 * - A at 0: crane 2 is nearer (10 m); its stretch is [20, 40], crane 1 at 0 is clear of 16.
 *   40 to 30 10 s, hoist 2, 30 to 20 10 s, hoist 2: done at 24, resting at 20.
 * - B at 1: crane 1 (the only idle one) would sweep [0, 20], which comes within 4 m of crane 2's
 *   [20, 40]: B waits.
 * - At 24 crane 1 (6 m away) is nearer than crane 2 (14 m); crane 2, idle at 20, is in the way
 *   and moves to 20 + 4 = 24 (4 s); crane 1 starts at 28: 0 to 6 6 s, hoist 2, 6 to 20 14 s,
 *   hoist 2: done at 52.
 * - A second A at 30: crane 2 (at 24) would sweep [20, 30], within 4 m of crane 1's [0, 20]:
 *   it waits. At 52 crane 1 rests at 20; crane 2 is nearer (6 m vs 10 m), pushes crane 1 to
 *   20 - 4 = 16 (4 s), starts at 56: 24 to 30 6 s, hoist 2, 30 to 20 10 s, hoist 2: done at 76.
 */
const twoCranes: ReferenceFixture = {
  id: "storage-two-cranes",
  title: "Two cranes on one runway wait for or push aside each other",
  kind: "deterministic",
  project: project(
    "two cranes",
    {
      entityTypes: PART,
      tables: [
        {
          id: "a",
          name: "A",
          columns: [{ name: "at", type: "duration", unit: "s" }],
          rows: [[0], [30]],
        },
        { id: "b", name: "B", columns: [{ name: "at", type: "duration", unit: "s" }], rows: [[1]] },
      ],
      objects: [
        {
          kind: "tableSource",
          id: "src_a",
          name: "A",
          entityType: "part",
          arrivals: { kind: "trace", table: "a", at: "at" },
        },
        {
          kind: "tableSource",
          id: "src_b",
          name: "B",
          entityType: "part",
          arrivals: { kind: "trace", table: "b", at: "at" },
        },
        crane({
          cranes: 2,
          trolley: mps(10),
          hoist: mps(1),
          lift: m(1),
          clearance: m(4),
        }),
        sink("exit"),
      ] as Objects,
      connections: [...chain("src_a", "crane", "exit"), ...chain("src_b", "crane")],
    },
    traced(200),
  ),
  layout: floor({
    crane: { x: 20, y: 5, size: { width: 40, depth: 10, height: 6 } },
    src_a: { x: 30, y: 5, size: BOX },
    src_b: { x: 6, y: 5, size: BOX },
    exit: { x: 20, y: 5, size: BOX },
  }),
  expected: {
    completions: 3,
    trace: {
      kinds: ["finish"],
      rows: [
        [24_000, "finish", "crane", 0],
        [52_000, "finish", "crane", 1],
        [76_000, "finish", "crane", 2],
      ],
    },
  },
};

/**
 * A lift from the ground floor to a mezzanine 4 m up: cabin of 2, 0.5 m/s (8 s a trip), doors
 * 2 s. p0 at 0 finds the cabin there: doors 0-2, up 2-10, doors 10-12. p1 (1 s) and p2 (2 s)
 * arrived after the cabin left: it comes down 12-20, takes both, doors 20-22, up 22-30, doors
 * 30-32.
 */
const liftCycle: ReferenceFixture = {
  id: "storage-lift",
  title: "A lift fetches waiting loads and carries a cabin-full between levels",
  kind: "deterministic",
  project: project(
    "lift",
    {
      entityTypes: PART,
      objects: [
        source("src", 1, 3),
        { kind: "lift", id: "lift", name: "Lift", cabin: 2, speed: mps(0.5), doorTime: seconds(2) },
        sink("exit"),
      ] as Objects,
      connections: chain("src", "lift", "exit"),
    },
    traced(100),
  ),
  layout: floor(
    {
      src: { x: 2, y: 2, size: BOX },
      lift: { x: 6, y: 2, size: BOX },
      exit: { x: 10, y: 2, level: "mezz", size: BOX },
    },
    { levels: [{ id: "mezz", name: "Mezzanine", elevation: 4 }] },
  ),
  expected: {
    completions: 3,
    trace: {
      kinds: ["finish"],
      rows: [
        [12_000, "finish", "lift", 0],
        [32_000, "finish", "lift", 1],
        [32_000, "finish", "lift", 2],
      ],
    },
  },
};

export const STORAGE_FIXTURES: readonly ReferenceFixture[] = [
  putAwayNearest,
  putAwaySequential,
  putAwayClass,
  pickLifo,
  blocked("relocate", [
    [31, 0],
    [38, 1],
    [43, 2],
    [46, 3],
  ]),
  blocked("wait", [
    [28, 1],
    [31, 0],
    [34, 3],
    [37, 2],
  ]),
  tour("sShape", 59),
  tour("largestGap", 53),
  tour("nearestNeighbour", 55),
  craneSimultaneous,
  craneSequential,
  craneTurned(30),
  craneTurned(45),
  gantry,
  jibCycle("trolley-simultaneous", {}, [26_000, 60_000]),
  jibCycle("trolley-sequential", { motion: "sequential" }, [28_000, 66_000]),
  jibCycle(
    "luffing-simultaneous",
    { reach: { kind: "luff", speed: { value: 5, unit: "deg/s" }, boom: m(10) } },
    [26_374, 60_374],
  ),
  twoCranes,
  liftCycle,
];
