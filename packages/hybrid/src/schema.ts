import { AbmModel } from "@torvel/abm";
import { ObjectId } from "@torvel/contracts";
import { SdModel } from "@torvel/sd";
import { z } from "zod";

/** A drawn movement item's id (an area, a walker source, a road): `@torvel/contracts` movement.ts. */
const Id = z.string().min(1).max(64);

/**
 * A hybrid model: the project's process model (DES) plus a system dynamics model, an
 * agent-based model, or both, joined by couplings. Every part runs on the one clock of
 * docs/hybrid-time.md.
 */

const Coupling = z.discriminatedUnion("kind", [
  /**
   * The source creates entities as a Poisson process whose rate (entities per SD time
   * unit) is the SD variable `rate`, held over each SD step. The source's own
   * interarrival setting is not used.
   */
  z.object({ kind: z.literal("arrivals"), source: ObjectId, rate: z.string().min(1) }).strict(),
  /**
   * At every SD step the SD parameter `parameter` takes a process measure, read just
   * before the step's instant: system WIP, one object's occupancy, or entities
   * completed per SD time unit over the step that ended.
   */
  z
    .object({
      kind: z.literal("measure"),
      measure: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("wip") }).strict(),
        z.object({ kind: z.literal("occupancy"), object: ObjectId }).strict(),
        z.object({ kind: z.literal("completionRate") }).strict(),
      ]),
      parameter: z.string().min(1),
    })
    .strict(),
  /**
   * Agents may release entities into this source (the abm `release` action) and own
   * them until they leave. The source's own interarrival setting is not used.
   */
  z.object({ kind: z.literal("agentSource"), source: ObjectId }).strict(),
  /**
   * At every SD step the processor or resource pool `object` gets the SD variable `units`
   * (rounded half to even, kept within 1..10000) as its slots or units. Work in
   * progress is never cut short when it drops.
   */
  z.object({ kind: z.literal("capacity"), object: ObjectId, units: z.string().min(1) }).strict(),
  /**
   * A walker who reaches a server of the drawn service area `area` becomes an entity at the
   * source `source` (seize a resource there, as any entity would) and stands at the server
   * until that entity leaves through a sink. The area's own service time is not used.
   */
  z.object({ kind: z.literal("walkerService"), area: Id, source: ObjectId }).strict(),
  /**
   * The resource pool `pool` starts with no units; each walker from the drawn source
   * `walkers` who reaches the exit at the end of its route adds one (staff arriving for
   * their shift).
   */
  z.object({ kind: z.literal("walkerStaff"), walkers: Id, pool: ObjectId }).strict(),
  /** Each vehicle that leaves the road network at the end of `road` becomes an entity at `source`. */
  z.object({ kind: z.literal("vehicleArrivals"), road: Id, source: ObjectId }).strict(),
  /**
   * Each entity that leaves through the sink `sink` sends a vehicle from the drawn vehicle
   * source `vehicles`, which then makes no arrivals of its own.
   */
  z.object({ kind: z.literal("vehicleDepartures"), sink: ObjectId, vehicles: Id }).strict(),
]);
export type Coupling = z.infer<typeof Coupling>;

export const HybridModel = z
  .object({
    sd: SdModel.optional(),
    abm: AbmModel.optional(),
    couplings: z.array(Coupling).default([]),
  })
  .strict();
export type HybridModel = z.infer<typeof HybridModel>;
export type HybridModelInput = z.input<typeof HybridModel>;

export const HybridIssue = z
  .object({
    code: z.enum(["sd", "abm", "coupling", "time", "movement"]),
    path: z.string(),
    message: z.string(),
  })
  .strict();
export type HybridIssue = z.infer<typeof HybridIssue>;
