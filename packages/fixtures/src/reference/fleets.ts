import type { LayoutInput, ProjectInput } from "@torvel/contracts";
import { chain, constant, project, seconds } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

// Fleets (docs/simulation-semantics.md, "Fleets"). Every time below is worked out by hand from
// the drive-time rule: from rest to rest over d metres at top speed v, acceleration a and
// deceleration b, t = v/a + v/b + (d - v²/2a - v²/2b)/v when the vehicle reaches v, else
// t = u/a + u/b with u = sqrt(2dab/(a+b)); seconds round half to even to whole milliseconds.

const BOX = { width: 2, depth: 2, height: 1 };
const at = (x: number, y = 0) => ({ x, y, size: BOX });
const TRACE = { kind: "bounded", maxEntries: 1000 } as const;
const mps2 = (value: number) => ({ value, unit: "m/s2" }) as const;
const PRIO = [{ id: "part", name: "Part", attributes: { prio: { type: "number", default: 0 } } }];

/**
 * A near-constant-speed vehicle: 1 m/s, speeding up and braking at 20 m/s², so each ramp takes
 * 0.05 s over 0.025 m and a drive of d metres takes 0.05 + 0.05 + (d - 0.05) = d + 0.05 s.
 */
const BRISK = {
  kind: "custom",
  speed: { value: 1, unit: "m/s" },
  acceleration: mps2(20),
  deceleration: mps2(20),
} as const;

type FleetFields = Record<string, unknown>;

/** A source at `pickup` feeding a Fleet Transport to a sink at `dropoff`, with one fleet. */
const carry = (
  name: string,
  fleet: FleetFields,
  source: FleetFields,
  horizon: number,
  transport: FleetFields = {},
): ProjectInput =>
  project(
    name,
    {
      entityTypes: PRIO,
      objects: [
        { kind: "fleet", id: "fleet", name: "Fleet", vehicles: 1, vehicle: BRISK, ...fleet },
        { kind: "source", id: "pickup", name: "Pickup", entityType: "part", ...source },
        {
          kind: "fleetTransport",
          id: "carry",
          name: "Carry",
          fleet: "fleet",
          ...transport,
        },
        { kind: "sink", id: "dropoff", name: "Drop-off" },
      ],
      connections: chain("pickup", "carry", "dropoff"),
    } as NonNullable<ProjectInput["model"]>,
    { horizon: seconds(horizon), trace: TRACE },
  );

type FloorInput = Extract<LayoutInput, { schemaVersion: 2 }>;
const floor = (objects: FloorInput["objects"]): FloorInput => ({
  schemaVersion: 2,
  units: "m",
  objects,
});

/**
 * Trapezoid profile: 2 m/s, speeding up at 0.5 m/s² (4 m to top speed) and braking at 1 m/s²
 * (2 m). Home (0,0) to the pickup (10,0): 10 >= 4 + 2, so t = 2/0.5 + 2/1 + (10 - 6)/2 = 8 s.
 * Pickup to drop-off (50,0), 40 m: 4 + 2 + 34/2 = 23 s, so the part is unloaded at 31 s. Home
 * again, 50 m: 6 + 44/2 = 28 s, back at 59 s. Over 100 s: on the job 31 s (0.31), driving
 * 8 + 23 + 28 = 59 s (0.59); the part spends 31 s in the transport.
 */
export const fleetTrapezoid: ReferenceFixture = {
  id: "fleet-trapezoid",
  title: "A vehicle's drive time follows its trapezoid speed profile, by hand",
  kind: "deterministic",
  project: carry(
    "fleet trapezoid",
    {
      vehicle: {
        kind: "custom",
        speed: { value: 2, unit: "m/s" },
        acceleration: mps2(0.5),
        deceleration: mps2(1),
      },
    },
    { interarrival: constant(1000), maxArrivals: 1 },
    100,
  ),
  layout: floor({ fleet: at(0), pickup: at(10), dropoff: at(50) }),
  expected: {
    completions: 1,
    objects: {
      carry: { meanTimeInObjectSeconds: 31 },
      fleet: { utilizationCalendar: 0.31, travelShare: 0.59 },
    },
    trace: {
      kinds: ["dispatch", "load", "unload", "complete"],
      rows: [
        [0, "dispatch", "carry", 0],
        [8000, "load", "carry", 0],
        [31000, "unload", "carry", 0],
        [31000, "complete", "dropoff", 0],
      ],
    },
  },
};

/**
 * Triangle profile: the same vehicle over 4 m never reaches 2 m/s (it would need 6 m). It peaks
 * at u = sqrt(2 * 4 * 0.5 * 1 / 1.5) = sqrt(8/3) = 1.63299 m/s, so t = u/0.5 + u/1 = 3u =
 * 4.898979 s, 4899 ms. Home (0,0), pickup (4,0), drop-off (8,0): loaded at 4899 ms, unloaded at
 * 9798 ms.
 */
export const fleetTriangle: ReferenceFixture = {
  id: "fleet-triangle",
  title: "A drive too short to reach top speed peaks and brakes at once, by hand",
  kind: "deterministic",
  project: carry(
    "fleet triangle",
    {
      vehicle: {
        kind: "custom",
        speed: { value: 2, unit: "m/s" },
        acceleration: mps2(0.5),
        deceleration: mps2(1),
      },
      parking: "stay",
    },
    { interarrival: constant(1000), maxArrivals: 1 },
    20,
  ),
  layout: floor({ fleet: at(0), pickup: at(4), dropoff: at(8) }),
  expected: {
    completions: 1,
    trace: {
      kinds: ["load", "unload"],
      rows: [
        [4899, "load", "carry", 0],
        [9798, "unload", "carry", 0],
      ],
    },
  },
};

/**
 * Two vehicles at home H(0,0), staying where they unload. Part 0 at t = 0 at P1(10,0) goes to
 * D1(20,0): both vehicles tie (same place, both free since 0), so vehicle 1 goes: 10.05 s there,
 * 10.05 s on, unloaded at 20.1 s; it stays at D1. Part 1 appears at t = 100 s at P2(30,0) for
 * D2(40,0). Vehicle 1 at D1 is 10 m away (10.05 s), vehicle 2 at home 30 m (30.05 s).
 * Nearest idle sends vehicle 1: loaded at 110.05 s, unloaded at 120.1 s. Free longest (fifo)
 * sends vehicle 2, free since 0: loaded at 130.05 s, unloaded at 140.1 s.
 */
const twoJobs = (name: string, dispatch: FleetFields): ProjectInput =>
  project(
    name,
    {
      entityTypes: PRIO,
      objects: [
        {
          kind: "fleet",
          id: "fleet",
          name: "Fleet",
          vehicles: 2,
          vehicle: BRISK,
          parking: "stay",
          dispatch,
        },
        {
          kind: "source",
          id: "p1",
          name: "P1",
          entityType: "part",
          interarrival: constant(1000),
          maxArrivals: 1,
        },
        { kind: "fleetTransport", id: "t1", name: "T1", fleet: "fleet" },
        { kind: "sink", id: "d1", name: "D1" },
        {
          kind: "source",
          id: "p2",
          name: "P2",
          entityType: "part",
          interarrival: constant(1000),
          startAt: seconds(100),
          maxArrivals: 1,
        },
        { kind: "fleetTransport", id: "t2", name: "T2", fleet: "fleet" },
        { kind: "sink", id: "d2", name: "D2" },
      ],
      connections: [...chain("p1", "t1", "d1"), ...chain("p2", "t2", "d2")],
    } as NonNullable<ProjectInput["model"]>,
    { horizon: seconds(200), trace: TRACE },
  );

const TWO_JOBS_FLOOR = floor({
  fleet: at(0),
  p1: at(10),
  d1: at(20),
  p2: at(30),
  d2: at(40),
});

export const fleetDispatchNearest: ReferenceFixture = {
  id: "fleet-dispatch-nearest",
  title: "Nearest-idle dispatch sends the free vehicle closest to the pickup",
  kind: "deterministic",
  project: twoJobs("fleet dispatch nearest", { kind: "nearestIdle" }),
  layout: TWO_JOBS_FLOOR,
  expected: {
    completions: 2,
    trace: {
      kinds: ["load", "unload"],
      rows: [
        [10050, "load", "t1", 0],
        [20100, "unload", "t1", 0],
        [110050, "load", "t2", 1],
        [120100, "unload", "t2", 1],
      ],
    },
  },
};

export const fleetDispatchFifo: ReferenceFixture = {
  id: "fleet-dispatch-fifo",
  title: "First-in-first-out dispatch sends the vehicle free longest, even when it is farther",
  kind: "deterministic",
  project: twoJobs("fleet dispatch fifo", { kind: "fifo" }),
  layout: TWO_JOBS_FLOOR,
  expected: {
    completions: 2,
    trace: {
      kinds: ["load", "unload"],
      rows: [
        [10050, "load", "t1", 0],
        [20100, "unload", "t1", 0],
        [130050, "load", "t2", 1],
        [140100, "unload", "t2", 1],
      ],
    },
  },
};

/**
 * One vehicle that carries two loads, home H(0,0), staying where it unloads. Part 0 appears at
 * P1(10,0) for D1(30,0) and part 1 at P2(20,0) for D2(40,0), both at 0 s. The vehicle takes both
 * requests, oldest first, and visits the pickups and then the drop-offs in that order, each leg
 * 10 m (10.05 s): loads at 10.05 and 20.1 s, unloads at 30.15 and 40.2 s. One load at a time
 * would deliver part 0 at 30.1 s, drive back to P2 (40.15 s) and deliver part 1 at 60.2 s.
 */
export const fleetMultiLoad: ReferenceFixture = {
  id: "fleet-multi-load",
  title: "A vehicle with room for two loads picks both up, then drops both off, in request order",
  kind: "deterministic",
  project: project(
    "fleet multi load",
    {
      entityTypes: PRIO,
      objects: [
        {
          kind: "fleet",
          id: "fleet",
          name: "Fleet",
          vehicles: 1,
          loads: 2,
          vehicle: BRISK,
          parking: "stay",
        },
        ...[1, 2].flatMap((n) => [
          {
            kind: "source",
            id: `p${n}`,
            name: `P${n}`,
            entityType: "part",
            interarrival: constant(1000),
            maxArrivals: 1,
          },
          { kind: "fleetTransport", id: `t${n}`, name: `T${n}`, fleet: "fleet" },
          { kind: "sink", id: `d${n}`, name: `D${n}` },
        ]),
      ],
      connections: [...chain("p1", "t1", "d1"), ...chain("p2", "t2", "d2")],
    } as NonNullable<ProjectInput["model"]>,
    { horizon: seconds(100), trace: TRACE },
  ),
  layout: floor({ fleet: at(0), p1: at(10), p2: at(20), d1: at(30), d2: at(40) }),
  expected: {
    completions: 2,
    trace: {
      kinds: ["dispatch", "load", "unload"],
      rows: [
        [0, "dispatch", "t1", 0],
        [0, "dispatch", "t2", 1],
        [10050, "load", "t1", 0],
        [20100, "load", "t2", 1],
        [30150, "unload", "t1", 0],
        [40200, "unload", "t2", 1],
      ],
    },
  },
};

/**
 * One vehicle, home H(0,0), staying where it unloads; a queue Q(10,0) feeds the transport to
 * D(20,0). Low-priority parts (prio 1) arrive at 0 and 2 s, a high-priority one (prio 5) at 3 s.
 * Part 0 is dispatched at once: 10.05 s to Q, 10.05 s to D, unloaded at 20.1 s. Then parts 1
 * (low, waiting since 2 s) and 2 (high, since 3 s) wait. By priority part 2 goes first although
 * it is younger: D to Q 10.05 s (loaded at 30.15 s), unloaded at 40.2 s; then part 1, loaded at
 * 50.25 s and unloaded at 60.3 s. Oldest first would swap them.
 */
export const fleetDispatchPriority: ReferenceFixture = {
  id: "fleet-dispatch-priority",
  title: "Priority dispatch serves the highest-ranked waiting request before older ones",
  kind: "deterministic",
  project: project(
    "fleet dispatch priority",
    {
      entityTypes: PRIO,
      objects: [
        {
          kind: "fleet",
          id: "fleet",
          name: "Fleet",
          vehicles: 1,
          vehicle: BRISK,
          parking: "stay",
          dispatch: { kind: "priority", priority: { attribute: "prio" } },
        },
        {
          kind: "source",
          id: "low",
          name: "Low",
          entityType: "part",
          interarrival: constant(2),
          maxArrivals: 2,
          assign: [{ attribute: "prio", value: { kind: "fixed", value: 1 } }],
        },
        {
          kind: "source",
          id: "high",
          name: "High",
          entityType: "part",
          interarrival: constant(1000),
          startAt: seconds(3),
          maxArrivals: 1,
          assign: [{ attribute: "prio", value: { kind: "fixed", value: 5 } }],
        },
        { kind: "queue", id: "q", name: "Q", capacity: { kind: "unbounded" } },
        { kind: "fleetTransport", id: "carry", name: "Carry", fleet: "fleet" },
        { kind: "sink", id: "d", name: "D" },
      ],
      connections: [
        { id: "c_low_q", from: "low", to: "q" },
        { id: "c_high_q", from: "high", to: "q" },
        ...chain("q", "carry", "d"),
      ],
    } as NonNullable<ProjectInput["model"]>,
    { horizon: seconds(100), trace: TRACE },
  ),
  layout: floor({ fleet: at(0), low: at(10, 10), high: at(10, -10), q: at(10), d: at(20) }),
  expected: {
    completions: 3,
    trace: {
      kinds: ["load", "unload"],
      rows: [
        [10050, "load", "carry", 0],
        [20100, "unload", "carry", 0],
        [30150, "load", "carry", 2],
        [40200, "unload", "carry", 2],
        [50250, "load", "carry", 1],
        [60300, "unload", "carry", 1],
      ],
    },
  },
};

/** A straight two-way aisle with corners every 10 m from x = 0 to x = 40. */
const corridor = (corners: readonly number[]): FloorInput["networks"] => [
  {
    id: "aisle",
    name: "Aisle",
    nodes: corners.map((x, i) => ({ id: `n${i}`, x, y: 0 })),
    segments: corners.slice(1).map((_, i) => ({
      id: `s${i}`,
      kind: "path" as const,
      from: `n${i}`,
      to: `n${i + 1}`,
    })),
  },
];

/**
 * Zone control on the aisle n0(0) n1(10) n2(20) n3(30) n4(40); home H at n0, pickup P at n2,
 * drop-off D at n4; two vehicles, loading takes 30 s. Drives take d + 0.05 s (see BRISK), and
 * a vehicle reaches a corner x metres into a drive at 0.05 + (x - 0.025) s.
 * - Part 0 at 0 s: vehicle 1 takes n0 n1 n2, reaches P at 20.05 s (frees n0 at 10.025 s, n1 and
 *   n2 at 20.05 s) and loads until 50.05 s.
 * - Part 1 at 1 s: vehicle 2 waits at home for n0 until 10.025 s, takes it, finds n1 taken and
 *   stops at its edge at 20.075 s; then takes n1 n2 and reaches P at 30.125 s; loaded 60.125 s.
 * - Vehicle 1 leaves P at 50.05 s with n2 n3 n4: unloads at D at 70.1 s (frees n2 at 60.075 s).
 * - Vehicle 2 leaves at 60.125 s with n2, finds n3 taken until 70.1 s, stops at its edge at
 *   70.175 s, then drives the last 10 m: unloaded at 80.225 s.
 * Without zone control part 1 would be loaded at 51.05 s and unloaded at 71.1 s.
 */
export const fleetZoneBlocking: ReferenceFixture = {
  id: "fleet-zone-blocking",
  title: "Under zone control a vehicle stops at a taken zone and goes on when it is freed",
  kind: "deterministic",
  project: carry(
    "fleet zone blocking",
    { vehicles: 2, parking: "stay", guidance: { kind: "network", zoneControl: true } },
    { interarrival: constant(1), maxArrivals: 2 },
    100,
    { loadTime: constant(30) },
  ),
  layout: {
    ...floor({ fleet: at(0), pickup: at(20), dropoff: at(40) }),
    networks: corridor([0, 10, 20, 30, 40]),
  },
  expected: {
    completions: 2,
    trace: {
      kinds: ["load", "unload"],
      rows: [
        [50050, "load", "carry", 0],
        [60125, "load", "carry", 1],
        [70100, "unload", "carry", 0],
        [80225, "unload", "carry", 1],
      ],
    },
  },
};

/**
 * A vehicle on its way home is sent to a new pickup. Home H(0,0); part 0 at P1(10,0) for
 * D1(30,0) at 0 s: loaded at 10.05 s, unloaded at 30.1 s, and the vehicle heads home (30 m).
 * Part 1 appears at P2(20,0) for D2(40,0) at 40 s, 9.9 s into that drive: 0.025 + 9.85 = 9.875 m
 * along at 1 m/s. It brakes (0.05 s, 0.025 m) to rest 9.9 m along, at (20.1,0), which is on the
 * way from D1 to P2: 0.1 m on, 0.05 + 0.05 + 0.05 / 1 = 0.15 s. Loaded at 40.2 s; unloaded 20 m
 * later at 60.25 s. Going home first would load at 80.2 s.
 */
export const fleetRedirect: ReferenceFixture = {
  id: "fleet-redirect",
  title: "A vehicle driving home brakes and turns to a new pickup on its way",
  kind: "deterministic",
  project: project(
    "fleet redirect",
    {
      entityTypes: PRIO,
      objects: [
        { kind: "fleet", id: "fleet", name: "Fleet", vehicles: 1, vehicle: BRISK },
        ...[1, 2].flatMap((n) => [
          {
            kind: "source",
            id: `p${n}`,
            name: `P${n}`,
            entityType: "part",
            interarrival: constant(1000),
            startAt: seconds(n === 1 ? 0 : 40),
            maxArrivals: 1,
          },
          { kind: "fleetTransport", id: `t${n}`, name: `T${n}`, fleet: "fleet" },
          { kind: "sink", id: `d${n}`, name: `D${n}` },
        ]),
      ],
      connections: [...chain("p1", "t1", "d1"), ...chain("p2", "t2", "d2")],
    } as NonNullable<ProjectInput["model"]>,
    { horizon: seconds(120), trace: TRACE },
  ),
  layout: floor({ fleet: at(0), p1: at(10), d1: at(30), p2: at(20), d2: at(40) }),
  expected: {
    completions: 2,
    trace: {
      kinds: ["load", "unload"],
      rows: [
        [10050, "load", "t1", 0],
        [30100, "unload", "t1", 0],
        [40200, "load", "t2", 1],
        [60250, "unload", "t2", 1],
      ],
    },
  },
};

/** A zone area across the x axis from `x0` to `x1`. */
const band = (id: string, x0: number, x1: number) => ({
  id,
  name: id,
  polygon: [
    { x: x0, y: -3 },
    { x: x1, y: -3 },
    { x: x1, y: 3 },
    { x: x0, y: 3 },
  ],
  rule: { kind: "zone" as const },
});

/**
 * Redirect under zone control: fleetRedirect's two jobs, a second vehicle, zone areas "near"
 * (x 2..8) and "mid" (x 15..25), and a third part at P3(14,0) for D3(50,0) at 41 s. Vehicle 1
 * leaves D1 for home at 30.1 s holding both zones ahead. Sent to P2 at 40 s, it stops at 40.05 s
 * 9.9 m along, at x = 20.1 inside "mid": it frees "near", which it had not reached, keeps "mid",
 * and loads at P2 at 40.2 s as before. Vehicle 2, at home, takes P3's part at 41 s through
 * "near": 14 m, loaded at 55.05 s; by then vehicle 1 has left "mid" (at x = 25, 45.2 s), so the
 * 36 m to D3 run unbroken: unloaded at 91.1 s. Were "near" kept, vehicle 2 would wait for it.
 */
export const fleetRedirectZones: ReferenceFixture = {
  id: "fleet-redirect-zones",
  title: "A vehicle sent elsewhere under zone control frees the zones it took on its way home",
  kind: "deterministic",
  project: project(
    "fleet redirect zones",
    {
      entityTypes: PRIO,
      objects: [
        {
          kind: "fleet",
          id: "fleet",
          name: "Fleet",
          vehicles: 2,
          vehicle: BRISK,
          guidance: { kind: "free", zoneControl: true },
        },
        ...[1, 2, 3].flatMap((n) => [
          {
            kind: "source",
            id: `p${n}`,
            name: `P${n}`,
            entityType: "part",
            interarrival: constant(1000),
            startAt: seconds(n === 1 ? 0 : n === 2 ? 40 : 41),
            maxArrivals: 1,
          },
          { kind: "fleetTransport", id: `t${n}`, name: `T${n}`, fleet: "fleet" },
          { kind: "sink", id: `d${n}`, name: `D${n}` },
        ]),
      ],
      connections: [
        ...chain("p1", "t1", "d1"),
        ...chain("p2", "t2", "d2"),
        ...chain("p3", "t3", "d3"),
      ],
    } as NonNullable<ProjectInput["model"]>,
    { horizon: seconds(120), trace: TRACE },
  ),
  layout: {
    ...floor({
      fleet: at(0),
      p1: at(10),
      d1: at(30),
      p2: at(20),
      d2: at(40),
      p3: at(14),
      d3: at(50),
    }),
    areas: [band("near", 2, 8), band("mid", 15, 25)],
  },
  expected: {
    completions: 3,
    trace: {
      kinds: ["load", "unload"],
      rows: [
        [10050, "load", "t1", 0],
        [30100, "unload", "t1", 0],
        [40200, "load", "t2", 1],
        [55050, "load", "t3", 2],
        [60250, "unload", "t2", 1],
        [91100, "unload", "t3", 2],
      ],
    },
  },
};

/**
 * Zone control in free space: a zone area spans x = 8..12 across the straight 20 m drive from
 * P(0,0) to D(20,0); home is at P and two vehicles carry. Part 0 at 0 s: vehicle 1 takes the
 * zone and drives 20 m (20.05 s), freeing the zone as it leaves it at 12 m, 0.05 + 11.975 =
 * 12.025 s; unloaded at 20.05 s. Part 1 at 1 s: vehicle 2 drives 8 m to the zone's edge (8.05 s,
 * there at 9.05 s), waits until 12.025 s, then drives the last 12 m (12.05 s): unloaded at
 * 24.075 s. Without zone control, at 21.05 s.
 */
export const fleetZoneArea: ReferenceFixture = {
  id: "fleet-zone-area",
  title: "In free space a vehicle stops at the edge of a zone area another vehicle is in",
  kind: "deterministic",
  project: carry(
    "fleet zone area",
    { vehicles: 2, parking: "stay", guidance: { kind: "free", zoneControl: true } },
    { interarrival: constant(1), maxArrivals: 2 },
    60,
  ),
  layout: {
    ...floor({ fleet: at(0), pickup: at(0), dropoff: at(20) }),
    areas: [
      {
        id: "crossing",
        name: "Crossing",
        polygon: [
          { x: 8, y: -3 },
          { x: 12, y: -3 },
          { x: 12, y: 3 },
          { x: 8, y: 3 },
        ],
        rule: { kind: "zone" },
      },
    ],
  },
  expected: {
    completions: 2,
    trace: {
      kinds: ["load", "unload"],
      rows: [
        [0, "load", "carry", 0],
        [1000, "load", "carry", 1],
        [20050, "unload", "carry", 0],
        [24075, "unload", "carry", 1],
      ],
    },
  },
};

/**
 * Battery: 0.075 % per metre (75 % per km), recharge below 20 %, charge to 90 %, linear at
 * 360 %/h (0.1 %/s) up to 80 %, one charger. Each part (every 1000 s at P(100,0)) costs a drive
 * home to P (100 m, 100.05 s), P to D(200,0) (100 m) and back home (200 m, 200.05 s): unloaded
 * 200.1 s and home 400.15 s after it appears, 30 % used. Levels at home: 70, 40, then 10 after
 * the third part, below 20 %: charging starts at 2400.15 s. From 10 to 80 % takes 70 / 0.1 =
 * 700 s; from 80 to 90 % takes (100 - 80) / 0.1 * ln((100 - 80) / (100 - 90)) = 200 ln 2 =
 * 138.629 s; 838.629 s in all, 838629 ms: done at 3238.779 s. The part that appeared at 3000 s
 * waited for it: loaded at 3338.829 s, unloaded at 3438.879 s.
 */
export const fleetBattery: ReferenceFixture = {
  id: "fleet-battery",
  title: "A vehicle below its recharge level charges at home along the documented curve",
  kind: "deterministic",
  project: carry(
    "fleet battery",
    {
      battery: {
        usePerKm: 75,
        chargeRate: 360,
        taperFrom: 80,
        rechargeBelow: 20,
        chargeTo: 90,
      },
    },
    { interarrival: constant(1000) },
    3600,
  ),
  layout: floor({ fleet: at(0), pickup: at(100), dropoff: at(200) }),
  expected: {
    completions: 4,
    trace: {
      kinds: ["unload", "chargeStart", "chargeEnd", "load"],
      rows: [
        [100050, "load", "carry", 0],
        [200100, "unload", "carry", 0],
        [1100050, "load", "carry", 1],
        [1200100, "unload", "carry", 1],
        [2100050, "load", "carry", 2],
        [2200100, "unload", "carry", 2],
        [2400150, "chargeStart", "fleet", null],
        [3238779, "chargeEnd", "fleet", null],
        [3338829, "load", "carry", 3],
        [3438879, "unload", "carry", 3],
      ],
    },
  },
};

/**
 * Head-on on a two-way aisle under zone control: one vehicle carries from the east end to the
 * west end while the other carries from west to east. Each takes the zones ahead of it until it
 * meets the other's; then each waits for a zone the other holds. Not a fixture with a result:
 * `packages/fixtures/test/fleets.test.ts` checks the run stops with error `deadlock` naming
 * the cycle.
 */
export const FLEET_DEADLOCK: { project: ProjectInput; layout: LayoutInput } = {
  project: project(
    "fleet deadlock",
    {
      entityTypes: PRIO,
      objects: [
        {
          kind: "fleet",
          id: "fleet",
          name: "Fleet",
          vehicles: 2,
          vehicle: BRISK,
          parking: "stay",
          guidance: { kind: "network", zoneControl: true },
        },
        {
          kind: "source",
          id: "east",
          name: "East",
          entityType: "part",
          interarrival: constant(1000),
          maxArrivals: 1,
        },
        { kind: "fleetTransport", id: "westward", name: "Westward", fleet: "fleet" },
        { kind: "sink", id: "west_dock", name: "West dock" },
        {
          kind: "source",
          id: "west",
          name: "West",
          entityType: "part",
          interarrival: constant(1000),
          maxArrivals: 1,
        },
        {
          kind: "fleetTransport",
          id: "eastward",
          name: "Eastward",
          fleet: "fleet",
          loadTime: constant(20),
        },
        { kind: "sink", id: "east_dock", name: "East dock" },
      ],
      connections: [
        ...chain("east", "westward", "west_dock"),
        ...chain("west", "eastward", "east_dock"),
      ],
    } as NonNullable<ProjectInput["model"]>,
    { horizon: seconds(200) },
  ),
  layout: {
    ...floor({
      fleet: at(0),
      west: at(0),
      east_dock: at(40),
      east: at(40),
      west_dock: at(0),
    }),
    networks: corridor([0, 10, 20, 30, 40]),
  },
};

/**
 * A speed limit on a network segment: P(0,0) to D(20,0) along n0(0) n1(10) n2(20), the segment
 * n1-n2 capped at 0.5 m/s. The BRISK vehicle (1 m/s, 20 m/s² both ways) speeds up from rest for
 * 0.05 s (0.025 m), cruises, and brakes from 1 to 0.5 m/s in 0.025 s over 0.01875 m so it enters
 * the slow segment at its limit: 0.05 + 0.025 + (10 - 0.04375) = 10.03125 s. On the slow segment
 * it cruises at 0.5 m/s and brakes to rest in 0.025 s over 0.00625 m: 0.025 + 9.99375 / 0.5 =
 * 20.0125 s. Unloaded at 30.04375 s, 30044 ms; without the limit, 20.05 s.
 */
export const fleetSpeedLimit: ReferenceFixture = {
  id: "fleet-speed-limit",
  title: "A vehicle slows to a segment's speed limit and brakes in time to enter it, by hand",
  kind: "deterministic",
  project: carry(
    "fleet speed limit",
    { parking: "stay", guidance: { kind: "network", zoneControl: false } },
    { interarrival: constant(1000), maxArrivals: 1 },
    60,
  ),
  layout: {
    ...floor({ fleet: at(0), pickup: at(0), dropoff: at(20) }),
    networks: [
      {
        id: "aisle",
        name: "Aisle",
        nodes: [0, 10, 20].map((x, i) => ({ id: `n${i}`, x, y: 0 })),
        segments: [
          { id: "fast", kind: "path", from: "n0", to: "n1" },
          {
            id: "slow",
            kind: "path",
            from: "n1",
            to: "n2",
            speedLimit: { value: 0.5, unit: "m/s" },
          },
        ],
      },
    ],
  },
  expected: {
    completions: 1,
    trace: {
      kinds: ["load", "unload"],
      rows: [
        [0, "load", "carry", 0],
        [30044, "unload", "carry", 0],
      ],
    },
  },
};

/**
 * A lift between levels: the pickup P(0,0) on the ground, the drop-off D(10,6) on a mezzanine
 * 4 m up. The vehicle drives 10 m to the lift (10.05 s, stopping there), rides 4 m at 0.5 m/s
 * (8 s), and drives 6 m from the lift to D (6.05 s): unloaded at 24.1 s.
 */
export const fleetLift: ReferenceFixture = {
  id: "fleet-lift",
  title: "A network-guided vehicle stops for a lift and rides it to another level, by hand",
  kind: "deterministic",
  project: carry(
    "fleet lift",
    { parking: "stay", guidance: { kind: "network", zoneControl: false } },
    { interarrival: constant(1000), maxArrivals: 1 },
    60,
  ),
  layout: {
    schemaVersion: 2,
    units: "m",
    levels: [{ id: "mezzanine", name: "Mezzanine", elevation: 4 }],
    objects: {
      fleet: at(0),
      pickup: at(0),
      dropoff: { x: 10, y: 6, level: "mezzanine", size: BOX },
    },
    networks: [
      {
        id: "floors",
        name: "Floors",
        nodes: [
          { id: "a", x: 0, y: 0 },
          { id: "lift_low", x: 10, y: 0 },
          { id: "lift_high", x: 10, y: 0, level: "mezzanine" },
          { id: "d", x: 10, y: 6, level: "mezzanine" },
        ],
        segments: [
          { id: "aisle", kind: "path", from: "a", to: "lift_low" },
          {
            id: "lift",
            kind: "lift",
            from: "lift_low",
            to: "lift_high",
            speed: { value: 0.5, unit: "m/s" },
          },
          { id: "mezz", kind: "path", from: "lift_high", to: "d" },
        ],
      },
    ],
  },
  expected: {
    completions: 1,
    trace: {
      kinds: ["load", "unload"],
      rows: [
        [0, "load", "carry", 0],
        [24100, "unload", "carry", 0],
      ],
    },
  },
};
