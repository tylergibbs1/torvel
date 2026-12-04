import { chain, constant, PART, project, seconds, unbounded } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

const OPERATOR = { kind: "resourcePool", id: "op", name: "Operator", capacity: 1 } as const;
const needsOperator = [{ pool: "op", quantity: 1 }];

/**
 * F6. The zero-buffer line (source every 1 s → A 2 s → B 5 s, [0, 30)) with A
 * needing the only operator. By default units are released when the part
 * leaves A (Seize–Delay–Release), so the operator stays with the part while
 * it is blocked: A holds a part from t = 0 to the horizon and each hand-over
 * to B is followed by a new seize at the same instant, so utilization = 1.
 */
export const operatorHeldWhileBlocked: ReferenceFixture = {
  id: "operator-held-while-blocked",
  title: "Operator held while the part is blocked (release on exit)",
  kind: "deterministic",
  project: project(
    "operator held",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(1),
          whenBlocked: "pauseArrivals",
        },
        OPERATOR,
        {
          kind: "processor",
          id: "a",
          name: "A",
          processTime: constant(2),
          resources: needsOperator,
        },
        { kind: "processor", id: "b", name: "B", processTime: constant(5) },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "a", "b", "exit"),
    },
    { horizon: seconds(30) },
  ),
  expected: {
    arrivals: 8,
    completions: 5,
    objects: {
      a: { states: { busy: 14, blocked: 16, starved: 0 } },
      op: { utilizationCalendar: 1 },
    },
  },
};

/**
 * F6, opt-in variant: `releaseOn: "processEnd"` frees the operator when
 * processing ends, so it is busy only while A processes: 14 s of 30.
 */
export const operatorReleasedAtProcessEnd: ReferenceFixture = {
  id: "operator-released-at-process-end",
  title: "Operator released when processing ends",
  kind: "deterministic",
  project: project(
    "operator released",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(1),
          whenBlocked: "pauseArrivals",
        },
        OPERATOR,
        {
          kind: "processor",
          id: "a",
          name: "A",
          processTime: constant(2),
          resources: needsOperator,
          releaseOn: "processEnd",
        },
        { kind: "processor", id: "b", name: "B", processTime: constant(5) },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "a", "b", "exit"),
    },
    { horizon: seconds(30) },
  ),
  expected: {
    arrivals: 8,
    completions: 5,
    objects: {
      a: { states: { busy: 14, blocked: 16, starved: 0 } },
      op: { utilizationCalendar: 14 / 30 },
    },
  },
};

/**
 * F5, first-come first-served. One operator. S1 sends parts at t = 0 and 3 s
 * through Q1 to P1 (two slots, 10 s); S2 sends one part at t = 10 s straight to
 * P2 (10 s). At t = 10 P1 frees the operator (phase 0) and S2's part arrives
 * (phase 2). The operator goes to the part waiting since t = 3, not to the
 * newcomer: starts at 0 (P1), 10 (P1), 20 (P2).
 */
export const grantOrderFifo: ReferenceFixture = {
  id: "grant-order-fifo",
  title: "Freed units go to the longest-waiting request",
  kind: "deterministic",
  project: project(
    "grant order",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "s1",
          name: "S1",
          entityType: "part",
          interarrival: constant(3),
          maxArrivals: 2,
        },
        { kind: "queue", id: "q1", name: "Q1", capacity: unbounded },
        {
          kind: "source",
          id: "s2",
          name: "S2",
          entityType: "part",
          interarrival: constant(100),
          startAt: seconds(10),
          maxArrivals: 1,
        },
        OPERATOR,
        {
          kind: "processor",
          id: "p1",
          name: "P1",
          capacity: 2,
          processTime: constant(10),
          resources: needsOperator,
        },
        {
          kind: "processor",
          id: "p2",
          name: "P2",
          processTime: constant(10),
          resources: needsOperator,
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [...chain("s1", "q1", "p1", "exit"), ...chain("s2", "p2", "exit")],
    },
    { horizon: seconds(31), trace: { kind: "bounded", maxEntries: 1000 } },
  ),
  expected: {
    completions: 3,
    trace: {
      kinds: ["start"],
      rows: [
        [0, "start", "p1", 0],
        [10_000, "start", "p1", 1],
        [20_000, "start", "p2", 2],
      ],
    },
  },
};

/**
 * F5, strict order. Two operators. Small parts arrive every 1 s from t = 0
 * (one operator each, 2 s, two slots); one Big part arrives at 0.5 s needing
 * both. Big queues for the pool at 0.5 s, so the small part arriving at 1 s
 * may not overtake it even though one unit is free. Both units are free at
 * t = 2 (small 0 ends): Big runs 2–4, then the two waiting small parts start.
 * Without strict order Big would never start: a unit is always busy.
 */
export const grantOrderStrict: ReferenceFixture = {
  id: "grant-order-strict",
  title: "A multi-unit request is not overtaken",
  kind: "deterministic",
  project: project(
    "strict order",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "s_small",
          name: "Small",
          entityType: "part",
          interarrival: constant(1),
        },
        { kind: "queue", id: "q_small", name: "Small queue", capacity: unbounded },
        {
          kind: "source",
          id: "s_big",
          name: "Big",
          entityType: "part",
          interarrival: constant(100),
          startAt: { value: 500, unit: "ms" },
          maxArrivals: 1,
        },
        { kind: "resourcePool", id: "op", name: "Operators", capacity: 2 },
        {
          kind: "processor",
          id: "p_small",
          name: "Small station",
          capacity: 2,
          processTime: constant(2),
          resources: [{ pool: "op", quantity: 1 }],
        },
        {
          kind: "processor",
          id: "p_big",
          name: "Big station",
          processTime: constant(2),
          resources: [{ pool: "op", quantity: 2 }],
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [
        ...chain("s_small", "q_small", "p_small", "exit"),
        ...chain("s_big", "p_big", "exit"),
      ],
    },
    { horizon: seconds(5), trace: { kind: "bounded", maxEntries: 1000 } },
  ),
  expected: {
    trace: {
      kinds: ["start"],
      rows: [
        [0, "start", "p_small", 0],
        [2000, "start", "p_big", 1],
        [4000, "start", "p_small", 2],
        [4000, "start", "p_small", 3],
      ],
    },
  },
};

/**
 * A station behind a router must be woken when the units it waits for are
 * released. P1 holds the operator 0–5 s; S2's part reaches P2 through a
 * router at t = 0 and must start at t = 5, not at S2's next arrival.
 */
export const resourceWaitBehindRouter: ReferenceFixture = {
  id: "resource-wait-behind-router",
  title: "Resource wait through a router",
  kind: "deterministic",
  project: project(
    "router wait",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "s1",
          name: "S1",
          entityType: "part",
          interarrival: constant(100),
          maxArrivals: 1,
        },
        {
          kind: "source",
          id: "s2",
          name: "S2",
          entityType: "part",
          interarrival: constant(100),
          maxArrivals: 2,
        },
        { kind: "router", id: "r", name: "Router", rule: { kind: "roundRobin", to: ["p2"] } },
        OPERATOR,
        {
          kind: "processor",
          id: "p1",
          name: "P1",
          processTime: constant(5),
          resources: needsOperator,
        },
        {
          kind: "processor",
          id: "p2",
          name: "P2",
          processTime: constant(1),
          resources: needsOperator,
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [...chain("s1", "p1", "exit"), ...chain("s2", "r", "p2", "exit")],
    },
    { horizon: seconds(10), trace: { kind: "bounded", maxEntries: 1000 } },
  ),
  expected: {
    completions: 2,
    trace: {
      kinds: ["start"],
      rows: [
        [0, "start", "p1", 0],
        [5000, "start", "p2", 1],
      ],
    },
  },
};

/**
 * A unit granted to a station whose upstream no longer offers anything is
 * returned at the end of the instant. P0 holds the operator 0–1 s. The part
 * created at t = 0 waits at a shortest-queue router in front of P1 and P2, so
 * both stations queue for the operator. At t = 1 P1 gets it and takes the
 * part. At t = 5 P1 releases it, it is granted to P2, and nothing comes; the
 * unit must go back to the pool so the part at t = 10 starts at the
 * least-loaded station in listed order, P1.
 */
export const unusedGrantReturned: ReferenceFixture = {
  id: "unused-grant-returned",
  title: "An unused grant returns to the pool",
  kind: "deterministic",
  project: project(
    "unused grant",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "s0",
          name: "S0",
          entityType: "part",
          interarrival: constant(100),
          maxArrivals: 1,
        },
        {
          kind: "source",
          id: "s",
          name: "S",
          entityType: "part",
          interarrival: constant(10),
          maxArrivals: 2,
        },
        {
          kind: "router",
          id: "r",
          name: "Router",
          rule: { kind: "shortestQueue", to: ["p1", "p2"] },
        },
        OPERATOR,
        {
          kind: "processor",
          id: "p0",
          name: "P0",
          processTime: constant(1),
          resources: needsOperator,
        },
        {
          kind: "processor",
          id: "p1",
          name: "P1",
          processTime: constant(4),
          resources: needsOperator,
        },
        {
          kind: "processor",
          id: "p2",
          name: "P2",
          processTime: constant(4),
          resources: needsOperator,
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [
        ...chain("s0", "p0", "exit"),
        ...chain("s", "r"),
        { id: "c_r_p1", from: "r", to: "p1" },
        { id: "c_r_p2", from: "r", to: "p2" },
        ...chain("p1", "exit"),
        ...chain("p2", "exit"),
      ],
    },
    { horizon: seconds(20), trace: { kind: "bounded", maxEntries: 1000 } },
  ),
  expected: {
    completions: 3,
    // P2 queues for the operator from 0 s; the grant it returns at 5 s ends
    // its wait, so it is starved (not waiting for a resource) from then on.
    objects: { p2: { states: { waitingResource: 5, starved: 15 } } },
    trace: {
      kinds: ["start"],
      rows: [
        [0, "start", "p0", 0],
        [1000, "start", "p1", 1],
        [10_000, "start", "p1", 2],
      ],
    },
  },
};
