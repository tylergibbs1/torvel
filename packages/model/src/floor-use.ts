import { byKind, type KindTable, type ModelObject } from "@torvel/contracts";

/**
 * How each kind takes floor space, for the overlap check: `solid` stands on its rectangle;
 * `joinsEnds` runs into the objects it connects, so overlapping them is how it is drawn;
 * `overhead` runs above the floor (a crane's runway), so anything may stand under it.
 * A new kind fails to compile here until it says which.
 */
export type FloorUse = "solid" | "joinsEnds" | "overhead";

const solid = () => "solid" as const;

const FLOOR_USE: KindTable<ModelObject, FloorUse> = {
  source: solid,
  tableSource: solid,
  sink: solid,
  queue: solid,
  storage: solid,
  delay: solid,
  processor: solid,
  resourcePool: solid,
  router: solid,
  batch: solid,
  split: solid,
  transportLink: () => "joinsEnds",
  conveyor: solid,
  transfer: solid,
  seize: solid,
  release: solid,
  gate: solid,
  match: solid,
  assemble: solid,
  unbatch: solid,
  assign: solid,
  measureStart: solid,
  measureEnd: solid,
  fleet: solid,
  fleetTransport: solid,
  rack: solid,
  pickTour: solid,
  crane: () => "overhead",
  jib: () => "overhead",
  lift: solid,
  bulkSupply: solid,
  tank: solid,
  // A pipe or valve runs into the tanks and stations it joins.
  pipe: () => "joinsEnds",
  valve: () => "joinsEnds",
  blender: solid,
  bulkDrain: solid,
  filler: solid,
  discharger: solid,
  railYard: solid,
  train: solid,
  railTransport: solid,
};

export const floorUse = (o: ModelObject): FloorUse => byKind(FLOOR_USE, o);
