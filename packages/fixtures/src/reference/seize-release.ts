import { chain, constant, PART, project, seconds, unbounded } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

const OPERATOR = { kind: "resourcePool", id: "op", name: "Operator", capacity: 1 } as const;
const TRACE = { kind: "bounded", maxEntries: 1000 } as const;

/**
 * Seize, two delays, Release: the operator stays with each part through both
 * delays (2 s + 1 s). Parts at 0, 1 and 2 s seize at 0, 3 and 6 and leave at
 * 3, 6 and 9; they wait 0, 2 and 4 s in the Seize, so cycle times are 3, 5
 * and 7 s (mean 5) and the operator is busy 9 s of 20.
 */
export const seizeHoldsAcrossObjects: ReferenceFixture = {
  id: "seize-holds-across-objects",
  title: "Seize holds a unit through several objects until Release",
  kind: "deterministic",
  project: project(
    "seize hold",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(1),
          maxArrivals: 3,
        },
        OPERATOR,
        {
          kind: "seize",
          id: "take",
          name: "Take operator",
          resourceSets: [[{ pool: "op", quantity: 1 }]],
        },
        { kind: "delay", id: "setup", name: "Set up", duration: constant(2), capacity: unbounded },
        { kind: "delay", id: "check", name: "Check", duration: constant(1), capacity: unbounded },
        { kind: "release", id: "give", name: "Give back" },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "take", "setup", "check", "give", "exit"),
    },
    { horizon: seconds(20), trace: TRACE },
  ),
  expected: {
    completions: 3,
    inSystemAtEnd: 0,
    entityTypes: { part: { completed: 3, meanCycleSeconds: 5 } },
    objects: {
      take: { entered: 3, exited: 3, meanTimeInObjectSeconds: 2 },
      op: { utilizationCalendar: 9 / 20 },
    },
    trace: {
      kinds: ["seize", "release"],
      rows: [
        [0, "seize", "take", 0],
        [3000, "release", "give", 0],
        [3000, "seize", "take", 1],
        [6000, "release", "give", 1],
        [6000, "seize", "take", 2],
        [9000, "release", "give", 2],
      ],
    },
  },
};

/**
 * Alternative sets [A] or [B], A preferred, a 4 s delay, then Release. Parts
 * at 0, 1, 2 s: the first takes A, the second B, the third waits until A comes
 * back at 4 and leaves at 8. A is busy 8 s of 10, B 4 s.
 */
export const seizeAlternatives: ReferenceFixture = {
  id: "seize-alternatives",
  title: "Seize takes the first alternative set that is free",
  kind: "deterministic",
  project: project(
    "seize alternatives",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(1),
          maxArrivals: 3,
        },
        { kind: "resourcePool", id: "a", name: "Fixture A", capacity: 1 },
        { kind: "resourcePool", id: "b", name: "Fixture B", capacity: 1 },
        {
          kind: "seize",
          id: "take",
          name: "Take a fixture",
          resourceSets: [[{ pool: "a", quantity: 1 }], [{ pool: "b", quantity: 1 }]],
        },
        { kind: "delay", id: "work", name: "Work", duration: constant(4), capacity: unbounded },
        { kind: "release", id: "give", name: "Give back" },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "take", "work", "give", "exit"),
    },
    { horizon: seconds(10) },
  ),
  expected: {
    completions: 3,
    entityTypes: { part: { completed: 3, meanCycleSeconds: 14 / 3 } },
    objects: {
      a: { utilizationCalendar: 0.8 },
      b: { utilizationCalendar: 0.4 },
    },
  },
};

const RANKED_PART = [
  { id: "part", name: "Part", attributes: { priority: { type: "number", default: 0 } } },
] as const;

/** One low-priority part at 0 s and one urgent part at 4 s through Seize → 10 s delay → Release. */
const preemptionLine = (policy: "wait" | "terminate", name: string) =>
  project(
    name,
    {
      entityTypes: [...RANKED_PART],
      objects: [
        {
          kind: "source",
          id: "src_low",
          name: "Routine",
          entityType: "part",
          interarrival: constant(100),
          maxArrivals: 1,
        },
        {
          kind: "source",
          id: "src_high",
          name: "Urgent",
          entityType: "part",
          interarrival: constant(100),
          startAt: seconds(4),
          maxArrivals: 1,
          assign: [{ attribute: "priority", value: { kind: "fixed", value: 1 } }],
        },
        OPERATOR,
        {
          kind: "seize",
          id: "take",
          name: "Take operator",
          resourceSets: [[{ pool: "op", quantity: 1 }]],
          priority: { attribute: "priority" },
          preemption: policy,
        },
        { kind: "delay", id: "work", name: "Work", duration: constant(10), capacity: unbounded },
        { kind: "release", id: "give", name: "Give back" },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [
        ...chain("src_low", "take", "work", "give", "exit"),
        { id: "c_src_high_take", from: "src_high", to: "take" },
      ],
    },
    { horizon: seconds(30), trace: TRACE },
  );

/**
 * Preemption, `wait`: the routine part (id 0) holds the operator from 0 s.
 * The urgent part (id 1) arrives at 4 s, outranks it and takes the operator
 * at once; the routine part's delay stops with 6 s left. The urgent part
 * gives the operator back at 14 s, the routine part gets it back and finishes
 * its last 6 s at 20 s. Cycle times 20 and 10 s; the operator is never idle
 * from 0 to 20 s.
 */
export const preemptionWait: ReferenceFixture = {
  id: "preemption-wait",
  title: "Preempted entity waits and resumes its remaining time",
  kind: "deterministic",
  project: preemptionLine("wait", "preemption wait"),
  expected: {
    completions: 2,
    scrapped: 0,
    entityTypes: { part: { completed: 2, meanCycleSeconds: 15 } },
    objects: {
      work: { meanTimeInObjectSeconds: 15 },
      op: { utilizationCalendar: 20 / 30 },
    },
    trace: {
      kinds: ["seize", "release", "preempt"],
      rows: [
        [0, "seize", "take", 0],
        [4000, "preempt", "op", 0],
        [4000, "seize", "take", 1],
        [14000, "release", "give", 1],
        [20000, "release", "give", 0],
      ],
    },
  },
};

/**
 * Preemption, `seizeAnyOther`, with sets [A] or [B] and a 10 s job. Routine
 * parts at 0 s (id 0) and 1 s (id 1) take A and B. The urgent part (id 2) at
 * 4 s takes A from part 0, which gives it back and waits for either set with
 * 6 s left. B comes free at 11 s, so part 0 takes it and finishes at 17 s
 * (with `wait` it would wait for A until 14 s and finish at 20 s).
 */
export const preemptionSeizeAnyOther: ReferenceFixture = {
  id: "preemption-seize-any-other",
  title: "Preempted entity takes whichever alternative set comes free first",
  kind: "deterministic",
  project: project(
    "preemption any other",
    {
      entityTypes: [...RANKED_PART],
      objects: [
        {
          kind: "source",
          id: "src_low",
          name: "Routine",
          entityType: "part",
          interarrival: constant(1),
          maxArrivals: 2,
        },
        {
          kind: "source",
          id: "src_high",
          name: "Urgent",
          entityType: "part",
          interarrival: constant(100),
          startAt: seconds(4),
          maxArrivals: 1,
          assign: [{ attribute: "priority", value: { kind: "fixed", value: 1 } }],
        },
        { kind: "resourcePool", id: "a", name: "Cell A", capacity: 1 },
        { kind: "resourcePool", id: "b", name: "Cell B", capacity: 1 },
        {
          kind: "seize",
          id: "take",
          name: "Take a cell",
          resourceSets: [[{ pool: "a", quantity: 1 }], [{ pool: "b", quantity: 1 }]],
          priority: { attribute: "priority" },
          preemption: "seizeAnyOther",
        },
        { kind: "delay", id: "work", name: "Work", duration: constant(10), capacity: unbounded },
        { kind: "release", id: "give", name: "Give back" },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [
        ...chain("src_low", "take", "work", "give", "exit"),
        { id: "c_src_high_take", from: "src_high", to: "take" },
      ],
    },
    { horizon: seconds(30), trace: TRACE },
  ),
  expected: {
    completions: 3,
    entityTypes: { part: { completed: 3, meanCycleSeconds: 37 / 3 } },
    trace: {
      kinds: ["seize", "release", "preempt"],
      rows: [
        [0, "seize", "take", 0],
        [1000, "seize", "take", 1],
        [4000, "preempt", "a", 0],
        [4000, "seize", "take", 2],
        [11000, "release", "give", 1],
        [14000, "release", "give", 2],
        [17000, "release", "give", 0],
      ],
    },
  },
};

/**
 * Preemption, `terminate`: the routine part loses the operator at 4 s and
 * leaves the system, counted as scrapped. The urgent part finishes at 14 s.
 */
export const preemptionTerminate: ReferenceFixture = {
  id: "preemption-terminate",
  title: "Preempted entity with terminate leaves the system as scrap",
  kind: "deterministic",
  project: preemptionLine("terminate", "preemption terminate"),
  expected: {
    arrivals: 2,
    completions: 1,
    scrapped: 1,
    inSystemAtEnd: 0,
    entityTypes: { part: { completed: 1, meanCycleSeconds: 10 } },
    objects: {
      work: { entered: 2, exited: 1 },
      op: { utilizationCalendar: 14 / 30 },
    },
    trace: {
      kinds: ["seize", "release", "preempt", "scrap"],
      rows: [
        [0, "seize", "take", 0],
        [4000, "preempt", "op", 0],
        [4000, "scrap", "work", 0],
        [4000, "seize", "take", 1],
        [14000, "release", "give", 1],
      ],
    },
  },
};
