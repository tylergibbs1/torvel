import type { LayoutInput, ProjectInput } from "@torvel/contracts";
import { chain, constant, PART, project, seconds, unbounded } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

// Routing on drawn networks (docs/simulation-semantics.md, "Space markup"). Every number
// below is worked out by hand from the drawing; the walker goes 1 m/s.

const BOX = { width: 2, depth: 2, height: 1 };

/** A walking operator at `home` serves one station; parts at 0 and 600 s, 120 s of work each. */
const walkingLine = (name: string): ProjectInput =>
  project(
    name,
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(600),
        },
        {
          kind: "resourcePool",
          id: "op",
          name: "Operator",
          capacity: 1,
          movement: { home: "op", speed: { value: 1, unit: "m/s" }, return: "home" },
        },
        {
          kind: "processor",
          id: "station",
          name: "Station",
          processTime: constant(120),
          resources: [{ pool: "op", quantity: 1 }],
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "station", "exit"),
    },
    { horizon: seconds(1200) },
  );

const seg = (id: string, from: string, to: string, extra: object = {}) => ({
  id,
  kind: "path" as const,
  from,
  to,
  ...extra,
});

/**
 * A hand-drawn aisle graph: a 30 x 40 m square A(0,0) B(30,0) C(30,40) D(0,40), an aisle
 * C to E(60,40) where the station stands, and a one-way diagonal from E to B (50 m).
 * Out: A-B-C-E and A-D-C-E are both 100 m (the diagonal runs the other way): 100 s.
 * Back: E-B-A is 50 + 30 = 80 m: 80 s. Each part waits 100 s for the operator and works
 * 120 s: 220 s in the station. The operator is in use 300 s per part, 180 walking: over
 * 1200 s, utilization 0.5 and walking share 0.3.
 */
export const networkWalk: ReferenceFixture = {
  id: "network-walk",
  title: "A walking operator takes the shortest way on a hand-drawn network, one-way segments too",
  kind: "deterministic",
  project: walkingLine("network walk"),
  layout: {
    schemaVersion: 2,
    units: "m",
    objects: { op: { x: 0, y: 0, size: BOX }, station: { x: 60, y: 40, size: BOX } },
    networks: [
      {
        id: "aisles",
        name: "Aisles",
        nodes: [
          { id: "a", x: 0, y: 0 },
          { id: "b", x: 30, y: 0 },
          { id: "c", x: 30, y: 40 },
          { id: "d", x: 0, y: 40 },
          { id: "e", x: 60, y: 40 },
        ],
        segments: [
          seg("ab", "a", "b"),
          seg("bc", "b", "c"),
          seg("ad", "a", "d"),
          seg("dc", "d", "c"),
          seg("ce", "c", "e"),
          seg("eb", "e", "b", { direction: "forward" }),
        ],
      },
    ],
  },
  expected: {
    completions: 2,
    objects: {
      station: { meanTimeInObjectSeconds: 220 },
      op: { utilizationCalendar: 0.5, travelShare: 0.3 },
    },
  },
};

/**
 * Two routes of equal length (40 m) round a 20 m square from home A(0,0) to the station at
 * C(20,20): through B(20,0) or D(0,20). Ties go to the route that, at the first place they
 * differ, turns to the corner with the smaller x: D, both ways. A-D has a 0.5 m/s limit, so
 * the tie is visible in time: 20 / 0.5 + 20 = 60 s each way (40 s had B won).
 * Station time 60 + 120 = 180 s; in use 240 s per part, 120 walking: 0.4 and 0.2.
 */
export const networkTieBreak: ReferenceFixture = {
  id: "network-tie-break",
  title: "Equal routes break ties by the smaller x, then y, at the first corner they differ",
  kind: "deterministic",
  project: walkingLine("network tie break"),
  layout: {
    schemaVersion: 2,
    units: "m",
    objects: { op: { x: 0, y: 0, size: BOX }, station: { x: 20, y: 20, size: BOX } },
    networks: [
      {
        id: "square",
        name: "Square",
        nodes: [
          { id: "a", x: 0, y: 0 },
          { id: "b", x: 20, y: 0 },
          { id: "c", x: 20, y: 20 },
          { id: "d", x: 0, y: 20 },
        ],
        // Drawn B side first, so drawing order alone would pick B.
        segments: [
          seg("ab", "a", "b"),
          seg("bc", "b", "c"),
          seg("ad", "a", "d", { speedLimit: { value: 0.5, unit: "m/s" } }),
          seg("dc", "d", "c"),
        ],
      },
    ],
  },
  expected: {
    completions: 2,
    objects: {
      station: { meanTimeInObjectSeconds: 180 },
      op: { utilizationCalendar: 0.4, travelShare: 0.2 },
    },
  },
};

const MEZZANINE: LayoutInput = {
  schemaVersion: 2,
  units: "m",
  levels: [{ id: "mezzanine", name: "Mezzanine", elevation: 4 }],
  objects: {
    op: { x: 0, y: 0, size: BOX },
    station: { x: 10, y: 6, level: "mezzanine", size: BOX },
  },
  networks: [
    {
      id: "floors",
      name: "Floors",
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "lift_low", x: 10, y: 0 },
        { id: "lift_high", x: 10, y: 0, level: "mezzanine" },
        { id: "s", x: 10, y: 6, level: "mezzanine" },
      ],
      segments: [
        seg("aisle", "a", "lift_low"),
        {
          id: "lift",
          kind: "lift",
          from: "lift_low",
          to: "lift_high",
          speed: { value: 0.5, unit: "m/s" },
        },
        seg("mezz", "lift_high", "s"),
      ],
    },
  ],
};

/**
 * The station stands on a mezzanine 4 m up. The operator walks 10 m to the lift (10 s),
 * rides 4 m at 0.5 m/s (8 s) and walks 6 m (6 s): 24 s each way. Station time 24 + 120 =
 * 144 s; in use 168 s per part, 48 walking: over 1200 s, 0.28 and 0.08.
 */
export const liftToMezzanine: ReferenceFixture = {
  id: "lift-to-mezzanine",
  title: "A walking operator rides a lift to a station on another level",
  kind: "deterministic",
  project: walkingLine("lift to mezzanine"),
  layout: MEZZANINE,
  expected: {
    completions: 2,
    objects: {
      station: { meanTimeInObjectSeconds: 144 },
      op: { utilizationCalendar: 0.28, travelShare: 0.08 },
    },
  },
};

/**
 * A Move To on the network carries parts from the source at (0,0) to the station at
 * (40,30) at 2 m/s, along A(0,0) to B(40,0) through corners at 10 and 20 m, then to C(40,30).
 * A speed-limit area (0.5 m/s) holds the middle of the piece from 10 to 20 m. Pieces:
 * 10 m at 2 (5 s), 10 m at 0.5 (20 s), 20 m at 2 (10 s), 30 m at 2 (15 s): 50 s in transit.
 */
export const moveAlongNetwork: ReferenceFixture = {
  id: "move-along-network",
  title: "A Move To takes the shortest network route, slowed by a speed-limit area",
  kind: "deterministic",
  project: project(
    "move along network",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(600),
        },
        {
          kind: "transportLink",
          id: "carry",
          name: "Carry",
          travel: { kind: "network", speed: { value: 2, unit: "m/s" } },
          capacity: unbounded,
        },
        { kind: "processor", id: "station", name: "Station", processTime: constant(60) },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "carry", "station", "exit"),
    },
    { horizon: seconds(1200) },
  ),
  layout: {
    schemaVersion: 2,
    units: "m",
    objects: { src: { x: 0, y: 0, size: BOX }, station: { x: 40, y: 30, size: BOX } },
    networks: [
      {
        id: "road",
        name: "Road",
        nodes: [
          { id: "a", x: 0, y: 0 },
          { id: "b", x: 40, y: 0 },
          { id: "c", x: 40, y: 30 },
        ],
        segments: [
          seg("ab", "a", "b", {
            via: [
              { x: 10, y: 0 },
              { x: 20, y: 0 },
            ],
          }),
          seg("bc", "b", "c"),
        ],
      },
    ],
    areas: [
      {
        id: "slow",
        name: "Slow zone",
        polygon: [
          { x: 12, y: -2 },
          { x: 18, y: -2 },
          { x: 18, y: 2 },
          { x: 12, y: 2 },
        ],
        rule: { kind: "speedLimit", speed: { value: 0.5, unit: "m/s" } },
      },
    ],
  },
  expected: {
    completions: 2,
    objects: { carry: { meanTimeInObjectSeconds: 50 } },
  },
};
