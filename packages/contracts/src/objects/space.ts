import { z } from "zod";
import { Capacity } from "../capacity.ts";
import { Distribution } from "../distribution.ts";
import { PathId } from "../ids.ts";
import { Length, Speed } from "../units.ts";
import { base, FAMILIAR_NAME, objectFamily, TIMED } from "./common.ts";

// The space family: objects that move entities across the floor or keep them there.

export const Travel = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("time"), time: Distribution }).strict(),
  z.object({ kind: z.literal("distance"), distance: Length, speed: Speed }).strict(),
  /** Follows the network segment `path` at `speed`; its drawn length sets the distance. */
  z.object({ kind: z.literal("path"), path: PathId, speed: Speed }).strict(),
  /**
   * Takes the shortest route along the layout's networks from the object that feeds this
   * Move To to the one it feeds, at `speed` (capped by speed limits on the way).
   */
  z.object({ kind: z.literal("network"), speed: Speed }).strict(),
]);
export type Travel = z.infer<typeof Travel>;

/**
 * Moves entities between objects. `capacity` bounds entities in transit.
 * Distance travel takes `distance / speed`; a layout path bound to such a link is
 * only checked against `distance`. Path travel takes the length of the layout
 * path it names, so moving the path's points changes the travel time.
 */
const TransportLink = z
  .object({ ...base, kind: z.literal("transportLink"), travel: Travel, capacity: Capacity })
  .strict();

/** Storage area: entities stay at least `dwell` (if given) and leave in order of readiness. */
const Storage = z
  .object({
    ...base,
    kind: z.literal("storage"),
    capacity: Capacity,
    dwell: Distribution.optional(),
  })
  .strict();

export const SPACE_FAMILY = objectFamily({
  objects: [TransportLink, Storage],
  labels: {
    transportLink: {
      label: "Move To",
      summary: "Moves entities to the next object over a distance or a layout path at a speed.",
      aliases: ["moveto", "move to", "path", "transportlink", "transport link", "transport"],
      basis: FAMILIAR_NAME,
    },
    storage: {
      label: "Storage",
      summary: "An area where entities stay at least a dwell time and leave in order of readiness.",
      aliases: ["storage"],
      basis: { kind: "precedent", source: "GPSS STORAGE; SimPy Store" },
    },
  },
  metrics: { transportLink: TIMED, storage: TIMED },
});
