import type { LayoutInput, ProjectInput } from "@torvel/contracts";
import { chain, constant, PART, project, seconds } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

const SIZE = { width: 2, depth: 2, height: 1 };

/** The operator's home at the origin, the station 60 m along x: a 60 s walk at 1 m/s. */
const FLOOR: LayoutInput = {
  schemaVersion: 1,
  units: "m",
  objects: {
    op: { x: 0, y: 0, size: SIZE },
    station: { x: 60, y: 0, size: SIZE },
  },
};

const walkingLine = (name: string, ret: "home" | "stay"): ProjectInput =>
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
          movement: { home: "op", speed: { value: 1, unit: "m/s" }, return: ret },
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

/**
 * Parts at 0 and 600 s. For each, the operator walks 60 s from home, works
 * 120 s and walks 60 s back: the part spends 180 s in the station (60 waiting
 * for the operator, 120 busy), the operator is in use 240 s of which 120
 * walking. Over 1200 s: pool utilization 0.4, walking share 0.2.
 */
export const walkToWorkAndBack: ReferenceFixture = {
  id: "walk-to-work-and-back",
  title: "A walking operator goes to the station and back home",
  kind: "deterministic",
  project: walkingLine("walk to work and back", "home"),
  layout: FLOOR,
  expected: {
    completions: 2,
    objects: {
      station: {
        meanTimeInObjectSeconds: 180,
        utilizationCalendar: 0.2,
        states: { waitingResource: 120, busy: 240, starved: 840 },
      },
      op: { utilizationCalendar: 0.4, travelShare: 0.2 },
    },
  },
};

/**
 * As above, but the operator waits at the station: only the first part waits
 * 60 s for the walk. Times in the station 180 and 120 s, mean 150; in use
 * 60 + 120 + 120 = 300 s (0.25), walking 60 s (0.05).
 */
export const walkAndStay: ReferenceFixture = {
  id: "walk-and-stay",
  title: "A walking operator stays where it last worked",
  kind: "deterministic",
  project: walkingLine("walk and stay", "stay"),
  layout: FLOOR,
  expected: {
    completions: 2,
    objects: {
      station: { meanTimeInObjectSeconds: 150, states: { waitingResource: 60 } },
      op: { utilizationCalendar: 0.25, travelShare: 0.05 },
    },
  },
};

const OPERATOR = {
  kind: "resourcePool",
  id: "op",
  name: "Operator",
  capacity: 1,
  movement: { home: "op", speed: { value: 1, unit: "m/s" } },
} as const;

/**
 * The belt to the station is drawn as a U through an aisle: up 40 m, across
 * 60 m, down 40 m, 140 m from the operator's home to the station although
 * they stand 60 m apart. The operator walks the aisle, 140 s each way at
 * 1 m/s. Parts leave at 0 and 600 s and ride the belt 14 s (10 m/s); each
 * waits 140 s for the operator and works 120 s: 260 s in the station. The
 * operator is in use 400 s per part, 280 of them walking: over 1200 s,
 * utilization 2/3 and walking share 7/15.
 */
export const walkAlongAisle: ReferenceFixture = {
  id: "walk-along-aisle",
  title: "A walking operator follows the drawn paths, not the straight line",
  kind: "deterministic",
  project: project(
    "walk along aisle",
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
          id: "belt",
          name: "Belt",
          travel: { kind: "path", path: "aisle", speed: { value: 10, unit: "m/s" } },
          capacity: { kind: "unbounded" },
        },
        OPERATOR,
        {
          kind: "processor",
          id: "station",
          name: "Station",
          processTime: constant(120),
          resources: [{ pool: "op", quantity: 1 }],
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "belt", "station", "exit"),
    },
    { horizon: seconds(1200) },
  ),
  layout: {
    ...FLOOR,
    paths: [
      {
        id: "aisle",
        transportLink: "belt",
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 40 },
          { x: 60, y: 40 },
          { x: 60, y: 0 },
        ],
      },
    ],
  },
  expected: {
    completions: 2,
    objects: {
      station: { meanTimeInObjectSeconds: 260 },
      op: { utilizationCalendar: 2 / 3, travelShare: 7 / 15 },
    },
  },
};

/**
 * A Seize 60 m from home takes the walking operator: each part waits 60 s
 * for the walk, is held 120 s at a Delay, and is released; the units walk
 * home from the Seize (60 s). Parts at 0 and 600 s: cycle 180 s; the
 * operator is in use 240 s per part, 120 walking: over 1200 s, 0.4 and 0.2.
 */
export const seizeWalkingUnits: ReferenceFixture = {
  id: "seize-walking-units",
  title: "A Seize waits for walking units to arrive",
  kind: "deterministic",
  project: project(
    "seize walking units",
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
        OPERATOR,
        {
          kind: "seize",
          id: "station",
          name: "Take operator",
          resourceSets: [[{ pool: "op", quantity: 1 }]],
        },
        {
          kind: "delay",
          id: "work",
          name: "Work",
          duration: constant(120),
          capacity: { kind: "unbounded" },
        },
        { kind: "release", id: "give", name: "Free operator" },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "station", "work", "give", "exit"),
    },
    { horizon: seconds(1200) },
  ),
  layout: FLOOR,
  expected: {
    completions: 2,
    objects: {
      station: { meanTimeInObjectSeconds: 60 },
      op: { utilizationCalendar: 0.4, travelShare: 0.2 },
    },
    entityTypes: { part: { meanCycleSeconds: 180 } },
  },
};
