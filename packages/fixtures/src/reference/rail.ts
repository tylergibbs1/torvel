import type { ProjectInput } from "@torvel/contracts";
import { chain, constant, PART, project, seconds } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

// Rail (docs/simulation-semantics.md, "Rail"). Every train below has top speed 10 m/s, speeds up
// at 0.5 m/s² (100 m to top speed, 20 s) and brakes at 1 m/s² (50 m, 10 s). From rest to rest
// over d >= 150 m a run takes 20 + 10 + (d - 150)/10 s; the first x <= 100 m take sqrt(x/0.25)
// s. A block is freed when the train's rear leaves it, so a train L metres long frees the track
// it started on L metres into its run. Seconds round half to even to whole milliseconds.

const TRACE = { kind: "bounded", maxEntries: 1000 } as const;
const mps2 = (value: number) => ({ value, unit: "m/s2" }) as const;
const metres = (value: number) => ({ value, unit: "m" }) as const;

/** A locomotive 20 m long: 10 m/s, 0.5 m/s² up, 1 m/s² down. */
const LOCO = {
  length: metres(20),
  speed: { value: 10, unit: "m/s" },
  acceleration: mps2(0.5),
  deceleration: mps2(1),
} as const;

type Fields = Record<string, unknown>;

/** Nodes along the x axis at the given positions, `n0`, `n1`, ... */
const line = (...xs: number[]) => xs.map((x, i) => ({ id: `n${i}`, x, y: 0 }));
/** Tracks joining consecutive nodes, named in order. */
const tracks = (...ids: string[]) => ids.map((id, i) => ({ id, from: `n${i}`, to: `n${i + 1}` }));

const yard = (fields: Fields): Fields => ({
  kind: "railYard",
  id: "yard",
  name: "Yard",
  ...fields,
});
const train = (id: string, fields: Fields): Fields => ({
  kind: "train",
  id,
  name: id.toUpperCase(),
  yard: "yard",
  locomotive: LOCO,
  ...fields,
});

const railProject = (
  name: string,
  objects: Fields[],
  horizon: number,
  extra: Partial<NonNullable<ProjectInput["model"]>> = {},
): ProjectInput =>
  project(
    name,
    { entityTypes: PART, objects, connections: [], ...extra } as NonNullable<ProjectInput["model"]>,
    { horizon: seconds(horizon), trace: TRACE },
  );

const TRAIN_KINDS = ["trainDepart", "trainHold", "trainArrive"] as const;

/**
 * Loading, a run and unloading. Track a runs 0-200 m, b 200-600 m. The train (loco 20 m, one
 * 15 m car for one entity) stands on a with its front at 200 m: it is already at the load track
 * at 0 s, and waits. The part arrives at 0 s and loads for 10 s. The run to the far end of b is
 * 400 m: 20 + 10 + 250/10 = 55 s, so it arrives at 65 s and unloads for 5 s: the part leaves at
 * 70 s, 70 s after it entered the Rail Transport.
 */
export const railLoadRunUnload: ReferenceFixture = {
  id: "rail-load-run-unload",
  title: "A train loads, runs with acceleration and braking, and unloads, by hand",
  kind: "deterministic",
  project: railProject(
    "rail load run unload",
    [
      yard({ nodes: line(0, 200, 600), tracks: tracks("a", "b") }),
      train("t1", {
        cars: [{ count: 1, length: metres(15), capacity: 1 }],
        start: { track: "a", facing: "n1" },
        itinerary: [
          { kind: "load", transport: "carry" },
          { kind: "unload", transport: "carry" },
        ],
      }),
      {
        kind: "source",
        id: "src",
        name: "Source",
        entityType: "part",
        interarrival: constant(1000),
        maxArrivals: 1,
      },
      {
        kind: "railTransport",
        id: "carry",
        name: "Carry",
        yard: "yard",
        loadTrack: "a",
        unloadTrack: "b",
        loadTime: constant(10),
        unloadTime: constant(5),
      },
      { kind: "sink", id: "out", name: "Out" },
    ],
    200,
    { connections: chain("src", "carry", "out") },
  ),
  expected: {
    completions: 1,
    objects: { carry: { meanTimeInObjectSeconds: 70 }, t1: { entered: 1, exited: 1 } },
    trace: {
      kinds: [...TRAIN_KINDS, "load", "unload", "complete"],
      rows: [
        [0, "trainArrive", "t1", null],
        [10000, "load", "carry", 0],
        [10000, "trainDepart", "t1", null],
        [65000, "trainArrive", "t1", null],
        [70000, "unload", "carry", 0],
        [70000, "complete", "out", 0],
      ],
    },
  },
};

/**
 * Headway behind signals. Tracks a 0-100, b 100-400, c 400-800, d 800-1200 m; each is a block.
 * Train A (20 m) stands on b with its front at 400 m and runs to the end of d: 800 m, 20 + 10 +
 * 650/10 = 95 s. Train B (20 m) stands on a with its front at 100 m and runs to the end of c.
 * At 0 s B's route stops at the signal into b, which A holds: B is held. A's rear leaves b 20 m
 * into its run, at sqrt(80) = 8.944 s, so B gets b at 8944 ms but not c, which A still holds:
 * its authority ends at 400 m, 300 m ahead, a run of 20 + 10 + 150/10 = 45 s that brakes from
 * 35 s on, to stop at the red signal at 53.944 s. A's rear leaves c 420 m into its run: 20 s to
 * 100 m, then 320 m at 10 m/s, at 52 s. B then has braked for 43.056 - 35 = 8.056 s: it is at
 * 100 + 250 + 10·8.056 - 8.056²/2 = 398.110432 m doing 1.944 m/s, and runs on from that speed to
 * 800 m: 401.889568 m, up to 10 m/s over (100 - 1.944²)/1 = 96.220864 m in 16.112 s, cruising
 * 401.889568 - 96.220864 - 50 = 255.668704 m in 25.5668704 s, braking 10 s: 51.6788704 s, so it
 * arrives at 103678.87, 103679 ms. It never stopped at the signal.
 */
export const railHeadway: ReferenceFixture = {
  id: "rail-headway",
  title:
    "A following train is held at red and runs on from its braking speed when the block clears",
  kind: "deterministic",
  project: railProject(
    "rail headway",
    [
      yard({ nodes: line(0, 100, 400, 800, 1200), tracks: tracks("a", "b", "c", "d") }),
      train("ta", {
        start: { track: "b", facing: "n2" },
        itinerary: [{ kind: "move", track: "d" }],
      }),
      train("tb", {
        start: { track: "a", facing: "n1" },
        itinerary: [{ kind: "move", track: "c" }],
      }),
    ],
    200,
  ),
  expected: {
    trace: {
      kinds: TRAIN_KINDS,
      rows: [
        [0, "trainDepart", "ta", null],
        [0, "trainHold", "tb", null],
        [8944, "trainDepart", "tb", null],
        [95000, "trainArrive", "ta", null],
        [103679, "trainArrive", "tb", null],
      ],
    },
  },
};

/**
 * Switch throw and route conflict order. Track far runs from n0 (-300 m) to n1 (0), main from
 * n1 to the switch at n2 (300 m); up (normal) and down (reverse) leave the switch, 300 m each.
 * The switch stands normal and throws in 5 s. T1 (on down) and T2 (on up), both 20 m with their
 * fronts at the switch, run to the far end of far. T1 asks first: it gets main and far, the
 * switch throws to reverse (0 to 5 s) and T1 waits at its signal, then runs 600 m: 20 + 10 +
 * 450/10 = 75 s, arriving at 80 s. T2 waits for main, which T1's rear leaves 320 m into its
 * run: 20 s to 100 m and 22 s more, at 47 s. T2 gets main, the switch throws back to normal (47
 * to 52 s), and T2 runs to the end of main, since T1 stands on far: 300 m, 45 s, held at 97 s.
 */
export const railSwitchConflict: ReferenceFixture = {
  id: "rail-switch-conflict",
  title: "Routes through a switch are set in the order asked, each after the switch throws",
  kind: "deterministic",
  project: railProject(
    "rail switch conflict",
    [
      yard({
        nodes: [
          { id: "n0", x: -300, y: 0 },
          { id: "n1", x: 0, y: 0 },
          { id: "n2", x: 300, y: 0 },
          { id: "up_end", x: 600, y: 0 },
          { id: "down_end", x: 600, y: 300 },
        ],
        tracks: [
          { id: "far", from: "n0", to: "n1" },
          { id: "main", from: "n1", to: "n2" },
          { id: "up", from: "n2", to: "up_end" },
          { id: "down", from: "n2", to: "down_end", length: metres(300) },
        ],
        switches: [
          { node: "n2", toe: "main", normal: "up", reverse: "down", throwTime: seconds(5) },
        ],
      }),
      train("t1", {
        start: { track: "down", facing: "n2" },
        itinerary: [{ kind: "move", track: "far" }],
      }),
      train("t2", {
        start: { track: "up", facing: "n2" },
        itinerary: [{ kind: "move", track: "far" }],
      }),
    ],
    200,
  ),
  expected: {
    trace: {
      kinds: [...TRAIN_KINDS, "switchThrow"],
      rows: [
        [0, "switchThrow", "yard", null],
        [0, "trainHold", "t1", null],
        [0, "trainHold", "t2", null],
        [5000, "trainDepart", "t1", null],
        [47000, "switchThrow", "yard", null],
        [52000, "trainDepart", "t2", null],
        [80000, "trainArrive", "t1", null],
        [97000, "trainHold", "t2", null],
      ],
    },
  },
};

/**
 * Decouple and couple. Tracks z (n0 at -300 m to n1 at 0), a (0-300), b (300-600), c (600-900).
 * T (two 15 m cars, then its 20 m loco) stands on a with its front at 300 m, so its cars stand
 * from 250 to 280 m. At 0 s it leaves both there and runs (loco only, 20 m) to the end of c,
 * 600 m: 75 s. Its rear leaves a 20 m into the run, at sqrt(80) = 8.944 s. Shunter S (20 m) on
 * z with its front at 0 m couples the cars on a: it waits for a, which T holds, gets it at
 * 8944 ms and runs up to the cars, 250 m: 20 + 10 + 100/10 = 40 s, coupling at 48.944 s. It then
 * runs to the far end of z: no way on past the cars, so it turns round and its loco leads from
 * 230 m back to -300 m, 530 m: 20 + 10 + 380/10 = 68 s, arriving at 116.944 s.
 */
export const railCoupleDecouple: ReferenceFixture = {
  id: "rail-couple-decouple",
  title: "A train leaves cars standing and a shunter couples them and pulls them away, by hand",
  kind: "deterministic",
  project: railProject(
    "rail couple decouple",
    [
      yard({
        nodes: line(-300, 0, 300, 600, 900),
        tracks: tracks("z", "a", "b", "c"),
      }),
      train("t", {
        cars: [{ count: 2, length: metres(15), capacity: 1 }],
        start: { track: "a", facing: "n2" },
        itinerary: [
          { kind: "decouple", cars: 2 },
          { kind: "move", track: "c" },
        ],
      }),
      train("s", {
        start: { track: "z", facing: "n1" },
        itinerary: [
          { kind: "couple", track: "a" },
          { kind: "move", track: "z" },
        ],
      }),
    ],
    200,
  ),
  expected: {
    trace: {
      kinds: [...TRAIN_KINDS, "couple", "decouple"],
      rows: [
        [0, "decouple", "t", null],
        [0, "trainDepart", "t", null],
        [0, "trainHold", "s", null],
        [8944, "trainDepart", "s", null],
        [48944, "trainArrive", "s", null],
        [48944, "couple", "s", null],
        [48944, "trainDepart", "s", null],
        [75000, "trainArrive", "t", null],
        [116944, "trainArrive", "s", null],
      ],
    },
  },
};

/**
 * Two trains head on: T1 on a wants b, T2 on b wants a. Each holds the block the other waits
 * for, so neither ever moves: the yard's waits name the cycle.
 */
export const RAIL_DEADLOCK = railProject(
  "rail deadlock",
  [
    yard({ nodes: line(0, 300, 600), tracks: tracks("a", "b") }),
    train("t1", { start: { track: "a", facing: "n1" }, itinerary: [{ kind: "move", track: "b" }] }),
    train("t2", { start: { track: "b", facing: "n1" }, itinerary: [{ kind: "move", track: "a" }] }),
  ],
  100,
);

export const RAIL_FIXTURES: readonly ReferenceFixture[] = [
  railLoadRunUnload,
  railHeadway,
  railSwitchConflict,
  railCoupleDecouple,
];
