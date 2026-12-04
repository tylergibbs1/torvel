import { z } from "zod";
import { Capacity, SlotCount } from "../capacity.ts";
import { ObjectId, ScheduleId } from "../ids.ts";
import { Speed } from "../units.ts";
import { base, FLOW, objectFamily, PriorityRule, ResourceRequirement, TIMED } from "./common.ts";

// The resources family: shared units and the objects that take and give them back.

/**
 * Units that walk to the Service or Seize that takes them at `speed`, along the
 * drawn layout paths (straight where none joins), starting from `home`.
 * Afterwards they walk back home (`return: "home"`) or wait where they worked
 * (`"stay"`).
 */
const Movement = z
  .object({
    home: ObjectId,
    speed: Speed,
    return: z.enum(["home", "stay"]).default("home"),
  })
  .strict();

/** Shared units (operators, forklifts, fixtures) that processors acquire. Not a flow node. */
export const ResourcePool = z
  .object({
    ...base,
    kind: z.literal("resourcePool"),
    capacity: SlotCount,
    schedule: ScheduleId.optional(),
    movement: Movement.optional(),
  })
  .strict();

/** Units granted together: every requirement in the set, at once, or none of them. */
const ResourceSet = z.array(ResourceRequirement).min(1).max(16);
export type ResourceSet = z.infer<typeof ResourceSet>;

/**
 * What happens to an entity holding units taken at a Seize when a request of
 * strictly higher rank needs them. `none`: they cannot be taken. `wait`: the
 * entity gives the units back, its timed activity stops and it stays where it
 * is until it gets the same units again. `seizeAnyOther`: like `wait`, but it
 * gives back everything it took at that Seize and takes whichever of that
 * Seize's sets comes free first. `terminate`: it gives back every unit it
 * holds and leaves the system, counted as scrapped.
 */
export const PreemptionPolicy = z.enum(["none", "wait", "seizeAnyOther", "terminate"]);
export type PreemptionPolicy = z.infer<typeof PreemptionPolicy>;

/**
 * Takes resource units for the entity, which keeps them while it moves on
 * through any objects until a Release gives them back (or it leaves the
 * system, which gives back whatever it still holds). Entities wait inside the
 * Seize (up to `capacity`) until one of `resourceSets` can be granted in full:
 * the sets are alternatives in order of preference, and one set means all of
 * it. Requests are served by rank (`priority`; none ranks 0), then first come,
 * first served, across every Seize and Service sharing a pool. A Seize request
 * may take units from entities of strictly lower rank whose Seize allows it
 * (`preemption`): the lowest rank first, then the most recent seize.
 */
const Seize = z
  .object({
    ...base,
    kind: z.literal("seize"),
    /** Empty while being set up; validation then refuses to run the model. */
    resourceSets: z.array(ResourceSet).max(8).default([]),
    capacity: Capacity.default({ kind: "unbounded" }),
    priority: PriorityRule.optional(),
    preemption: PreemptionPolicy.default("none"),
  })
  .strict();

/** Which units a Release gives back: everything the entity holds, or only units of `pools`. */
const ReleaseRule = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all") }).strict(),
  z.object({ kind: z.literal("pools"), pools: z.array(ObjectId).min(1).max(16) }).strict(),
]);
export type ReleaseRule = z.infer<typeof ReleaseRule>;

/** Zero-time pass-through that gives back units the entity took at Seize objects. */
const Release = z
  .object({
    ...base,
    kind: z.literal("release"),
    release: ReleaseRule.default({ kind: "all" }),
  })
  .strict();

export const RESOURCES_FAMILY = objectFamily({
  objects: [ResourcePool, Seize, Release],
  labels: {
    resourcePool: {
      label: "ResourcePool",
      summary: "Units (operators, tools) that Seize and Service take and give back.",
      aliases: ["resourcepool", "resource pool", "pool"],
      basis: { kind: "precedent", source: "JaamSim ResourcePool (Apache-2.0); SimPy Resource" },
    },
    seize: {
      label: "Seize",
      summary: "Takes units from resource pools for an entity, waiting until they are free.",
      aliases: ["seize", "acquire", "request"],
      basis: {
        kind: "precedent",
        source: "GPSS (1961) SEIZE, SIMAN SEIZE, JaamSim Seize, SimPy request",
      },
    },
    release: {
      label: "Release",
      summary: "Gives back units an entity took with a Seize.",
      aliases: ["release", "free"],
      basis: {
        kind: "precedent",
        source: "GPSS (1961) RELEASE, SIMAN RELEASE, JaamSim Release, SimPy release",
      },
    },
  },
  metrics: {
    resourcePool: [
      "occupancyMean",
      "occupancyMax",
      "utilizationCalendar",
      "utilizationScheduledAvailable",
      "travelShare",
    ],
    seize: TIMED,
    release: FLOW,
  },
});
