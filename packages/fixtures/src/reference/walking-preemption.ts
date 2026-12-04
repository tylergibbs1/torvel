import type { LayoutInput, ProjectInput } from "@torvel/contracts";
import { chain, constant, project, seconds, unbounded } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

const SIZE = { width: 2, depth: 2, height: 1 };
const TRACE = { kind: "bounded", maxEntries: 1000 } as const;

/**
 * Home at the origin, the routine Seize 30 m along x, the urgent Seize 40 m
 * beyond it along y: walks of 30 s (home to routine), 40 s (routine to
 * urgent) and 50 s (urgent to home) at 1 m/s.
 */
const FLOOR: LayoutInput = {
  schemaVersion: 1,
  units: "m",
  objects: {
    op: { x: 0, y: 0, size: SIZE },
    take_low: { x: 30, y: 0, size: SIZE },
    take_high: { x: 30, y: 40, size: SIZE },
  },
};

const RANKED_PART = [
  { id: "part", name: "Part", attributes: { priority: { type: "number", default: 0 } } },
] as const;

/** One routine part at 0 s, one urgent part at `urgentAt`, each Seize → delay → Release. */
const walkingPreemption = (
  name: string,
  policy: "wait" | "terminate",
  urgentAt: number,
): ProjectInput =>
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
          interarrival: constant(1000),
          maxArrivals: 1,
        },
        {
          kind: "source",
          id: "src_high",
          name: "Urgent",
          entityType: "part",
          interarrival: constant(1000),
          startAt: seconds(urgentAt),
          maxArrivals: 1,
          assign: [{ attribute: "priority", value: { kind: "fixed", value: 1 } }],
        },
        {
          kind: "resourcePool",
          id: "op",
          name: "Operator",
          capacity: 1,
          movement: { home: "op", speed: { value: 1, unit: "m/s" } },
        },
        {
          kind: "seize",
          id: "take_low",
          name: "Routine job",
          resourceSets: [[{ pool: "op", quantity: 1 }]],
          priority: { attribute: "priority" },
          preemption: policy,
        },
        {
          kind: "seize",
          id: "take_high",
          name: "Urgent job",
          resourceSets: [[{ pool: "op", quantity: 1 }]],
          priority: { attribute: "priority" },
        },
        {
          kind: "delay",
          id: "work_low",
          name: "Routine work",
          duration: constant(100),
          capacity: unbounded,
        },
        {
          kind: "delay",
          id: "work_high",
          name: "Urgent work",
          duration: constant(20),
          capacity: unbounded,
        },
        { kind: "release", id: "give_low", name: "Routine done" },
        { kind: "release", id: "give_high", name: "Urgent done" },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [
        ...chain("src_low", "take_low", "work_low", "give_low", "exit"),
        ...chain("src_high", "take_high", "work_high", "give_high"),
        { id: "c_give_high_exit", from: "give_high", to: "exit" },
      ],
    },
    { horizon: seconds(400), trace: TRACE },
  );

/**
 * Preempting a walking unit, `wait`. The operator walks 30 s to the routine
 * job and starts its 100 s at 30 s. The urgent part arrives at 50 s and
 * takes the operator: the routine part stops with 80 s left, and the
 * operator walks from the routine job to the urgent one (40 s, to 90 s),
 * works 20 s and is given back at 110 s. It walks home (50 s, to 160 s),
 * where the routine part's request takes it back: it walks to the routine
 * job (30 s, to 190 s), which finishes its last 80 s at 270 s, and walks
 * home (to 300 s). Cycle times 270 and 60 s; the operator is in use 0 to
 * 300 s, 180 of them walking: over 400 s, 0.75 and 0.45.
 */
export const walkingPreemptionWait: ReferenceFixture = {
  id: "walking-preemption-wait",
  title: "A preempted walking unit walks from its job to the preempting one",
  kind: "deterministic",
  project: walkingPreemption("walking preemption wait", "wait", 50),
  layout: FLOOR,
  expected: {
    completions: 2,
    entityTypes: { part: { completed: 2, meanCycleSeconds: 165 } },
    objects: {
      work_low: { meanTimeInObjectSeconds: 240 },
      op: { utilizationCalendar: 0.75, travelShare: 0.45 },
    },
    trace: {
      kinds: ["seize", "release", "preempt"],
      rows: [
        [0, "seize", "take_low", 0],
        [50000, "preempt", "op", 0],
        [50000, "seize", "take_high", 1],
        [110000, "release", "give_high", 1],
        [270000, "release", "give_low", 0],
      ],
    },
  },
};

/**
 * Preempting a walking unit, `terminate`, asked for while the unit is still
 * on its way. The urgent part arrives at 20 s, but the operator walking to
 * the routine job cannot be taken until it is there, at 30 s. Then the
 * routine part leaves as scrap and the operator walks on to the urgent job
 * (40 s, to 70 s), works 20 s, and walks home from 90 s to 140 s. The
 * urgent part's cycle is 70 s; the operator is in use 0 to 140 s, 120 of
 * them walking: over 400 s, 0.35 and 0.3.
 */
export const walkingPreemptionOnArrival: ReferenceFixture = {
  id: "walking-preemption-on-arrival",
  title: "A walking unit can be preempted once it has arrived",
  kind: "deterministic",
  project: walkingPreemption("walking preemption on arrival", "terminate", 20),
  layout: FLOOR,
  expected: {
    arrivals: 2,
    completions: 1,
    scrapped: 1,
    inSystemAtEnd: 0,
    entityTypes: { part: { completed: 1, meanCycleSeconds: 70 } },
    objects: {
      op: { utilizationCalendar: 0.35, travelShare: 0.3 },
    },
    trace: {
      kinds: ["seize", "release", "preempt"],
      rows: [
        [0, "seize", "take_low", 0],
        [30000, "preempt", "op", 0],
        [30000, "seize", "take_high", 1],
        [90000, "release", "give_high", 1],
      ],
    },
  },
};
