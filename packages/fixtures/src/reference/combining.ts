import type { ProjectInput } from "@torvel/contracts";
import { chain, constant, PART, project, seconds, unbounded } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

const TRACE = { kind: "bounded", maxEntries: 1000 } as const;
const BUFFER = { kind: "queue", id: "buf", name: "Buffer", capacity: unbounded } as const;
const EXIT = { kind: "sink", id: "exit", name: "Exit" } as const;

type ObjectInput = NonNullable<NonNullable<ProjectInput["model"]>["objects"]>[number];

/** One source of `type`, every `every` s from `start`, at most `max` entities. */
const source = (
  id: string,
  type: string,
  every: number,
  more: { start?: number; max?: number; order?: number } = {},
): ObjectInput => ({
  kind: "source",
  id,
  name: id,
  entityType: type,
  interarrival: constant(every),
  startAt: seconds(more.start ?? 0),
  ...(more.max === undefined ? {} : { maxArrivals: more.max }),
  assign:
    more.order === undefined
      ? []
      : [{ attribute: "order", value: { kind: "fixed", value: more.order } }],
});

/**
 * Parts every 1 s from 0 wait in a buffer for a gate that lets one through
 * every 3 s (at 0, 3, 6, 9). By 10 s four have passed, created at 0, 1, 2 and
 * 3 and leaving at 0, 3, 6 and 9: cycle times 0, 2, 4, 6, mean 3 s.
 */
export const taktGate: ReferenceFixture = {
  id: "takt-gate",
  title: "A takt gate lets one entity through per interval",
  kind: "deterministic",
  project: project(
    "takt gate",
    {
      entityTypes: PART,
      objects: [
        source("src", "part", 1),
        BUFFER,
        {
          kind: "gate",
          id: "gate",
          name: "Takt",
          control: { kind: "takt", interval: seconds(3), count: 1 },
        },
        EXIT,
      ],
      connections: chain("src", "buf", "gate", "exit"),
    },
    { horizon: seconds(10) },
  ),
  expected: {
    completions: 4,
    entityTypes: { part: { completed: 4, meanCycleSeconds: 3 } },
    objects: { gate: { entered: 4 } },
  },
};

/**
 * A gate open on a shift [5, 10) of a 10 s cycle. Parts every 2 s from 0: the
 * parts of 0, 2 and 4 wait for it to open at 5, those of 6 and 8 pass on
 * arrival. Cycle times 5, 3, 1, 0, 0: mean 1.8 s.
 */
export const scheduleGate: ReferenceFixture = {
  id: "schedule-gate",
  title: "A gate on a schedule opens with the shift",
  kind: "deterministic",
  project: project(
    "schedule gate",
    {
      entityTypes: PART,
      objects: [
        source("src", "part", 2),
        BUFFER,
        {
          kind: "gate",
          id: "gate",
          name: "Shift gate",
          control: { kind: "schedule", schedule: "late" },
        },
        EXIT,
      ],
      connections: chain("src", "buf", "gate", "exit"),
      schedules: [
        {
          id: "late",
          name: "Late",
          cycle: seconds(10),
          shifts: [{ start: seconds(5), end: seconds(10) }],
        },
      ],
    },
    { horizon: seconds(9) },
  ),
  expected: {
    completions: 5,
    entityTypes: { part: { completed: 5, meanCycleSeconds: 1.8 } },
  },
};

const ORDERED = [
  { id: "a", name: "Body", attributes: { order: { type: "number", default: 0 } } },
  { id: "b", name: "Lid", attributes: { order: { type: "number", default: 0 } } },
] as const;

/**
 * Bodies of orders 1 and 2 arrive at 0 and 1 s (entities 0 and 1); lids of
 * orders 2 and 1 at 2 and 3 s (entities 2 and 3). Matching on `order`, the lid
 * at 2 pairs with body 1 and the lid at 3 with body 0; the earliest-first
 * pairing would have been the other way round.
 */
export const matchByKey: ReferenceFixture = {
  id: "match-by-key",
  title: "Match pairs entities with equal keys",
  kind: "deterministic",
  project: project(
    "match by key",
    {
      entityTypes: [...ORDERED],
      objects: [
        source("a1", "a", 100, { start: 0, max: 1, order: 1 }),
        source("a2", "a", 100, { start: 1, max: 1, order: 2 }),
        source("b2", "b", 100, { start: 2, max: 1, order: 2 }),
        source("b1", "b", 100, { start: 3, max: 1, order: 1 }),
        { kind: "match", id: "match", name: "Pair", entityTypes: ["a", "b"], key: "order" },
        EXIT,
      ],
      connections: [
        ...["a1", "a2", "b2", "b1"].map((s) => ({ id: `c_${s}`, from: s, to: "match" })),
        { id: "c_match_exit", from: "match", to: "exit" },
      ],
    },
    { horizon: seconds(5), trace: TRACE },
  ),
  expected: {
    completions: 4,
    entityTypes: {
      a: { completed: 2, meanCycleSeconds: (1 + 3) / 2 },
      b: { completed: 2, meanCycleSeconds: 0 },
    },
    trace: {
      kinds: ["match"],
      rows: [
        [2000, "match", "match", 1],
        [3000, "match", "match", 0],
      ],
    },
  },
};

/**
 * Bodies every 1 s and lids every 3 s from 0 into a Match holding one of each
 * type. The body of 2 is refused (a body waits already) while the lid of 3
 * must still get in: each type has its own line. Pairs at 0, 3 and 6 with the
 * bodies of 0, 1 and 2: body cycle times 0, 2, 4, mean 2 s.
 */
export const matchLinesPerType: ReferenceFixture = {
  id: "match-lines-per-type",
  title: "A full side of a Match does not hold up the other",
  kind: "deterministic",
  project: project(
    "match lines",
    {
      entityTypes: [...ORDERED],
      objects: [
        source("src_a", "a", 1),
        source("src_b", "b", 3),
        {
          kind: "match",
          id: "match",
          name: "Pair",
          entityTypes: ["a", "b"],
          capacity: { kind: "finite", value: 1 },
        },
        EXIT,
      ],
      connections: [
        { id: "c_a", from: "src_a", to: "match" },
        { id: "c_b", from: "src_b", to: "match" },
        { id: "c_match_exit", from: "match", to: "exit" },
      ],
    },
    { horizon: seconds(7) },
  ),
  expected: {
    completions: 6,
    entityTypes: {
      a: { completed: 3, meanCycleSeconds: 2 },
      b: { completed: 3, meanCycleSeconds: 0 },
    },
  },
};

/**
 * A cart is one frame and four wheels. Frames every 4 s and wheels every 1 s
 * from 0 (two frames, eight wheels): sets are complete at 3 and 7 s, each
 * fitted for 1 s, then taken apart again. Every part leaves 1 s after its set
 * is complete with its own creation time: frames 4 and 4 s, wheels 4, 3, 2, 1
 * twice, mean 2.5 s. Created: 2 carts and 10 parts back; consumed: 10 parts
 * and 2 carts.
 */
export const assembleAndUnbatch: ReferenceFixture = {
  id: "assemble-and-unbatch",
  title: "Assemble a bill of materials, then take it apart",
  kind: "deterministic",
  project: project(
    "assemble",
    {
      entityTypes: [
        { id: "frame", name: "Frame" },
        { id: "wheel", name: "Wheel" },
        { id: "cart", name: "Cart" },
      ],
      objects: [
        source("frames", "frame", 4, { max: 2 }),
        source("wheels", "wheel", 1, { max: 8 }),
        {
          kind: "assemble",
          id: "asm",
          name: "Assemble",
          parts: [
            { entityType: "frame", quantity: 1 },
            { entityType: "wheel", quantity: 4 },
          ],
          outputEntityType: "cart",
        },
        { kind: "processor", id: "fit", name: "Fit", processTime: constant(1) },
        { kind: "unbatch", id: "apart", name: "Take apart" },
        EXIT,
      ],
      connections: [
        { id: "c_frames", from: "frames", to: "asm" },
        { id: "c_wheels", from: "wheels", to: "asm" },
        ...chain("asm", "fit", "apart", "exit"),
      ],
    },
    { horizon: seconds(10) },
  ),
  expected: {
    completions: 10,
    created: 12,
    consumed: 12,
    entityTypes: {
      frame: { completed: 2, meanCycleSeconds: 4 },
      wheel: { completed: 8, meanCycleSeconds: 2.5 },
    },
  },
};

/** An Unbatch passes entities made of nothing as they are. */
export const unbatchPassesSingles: ReferenceFixture = {
  id: "unbatch-passes-singles",
  title: "Unbatch passes an entity that is not a batch",
  kind: "deterministic",
  project: project(
    "unbatch singles",
    {
      entityTypes: PART,
      objects: [
        source("src", "part", 1, { max: 3 }),
        { kind: "unbatch", id: "apart", name: "Take apart" },
        EXIT,
      ],
      connections: chain("src", "apart", "exit"),
    },
    { horizon: seconds(5) },
  ),
  expected: {
    completions: 3,
    created: 0,
    consumed: 0,
    entityTypes: { part: { completed: 3, meanCycleSeconds: 0 } },
  },
};
