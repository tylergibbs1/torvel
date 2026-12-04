import { z } from "zod";
import { Capacity } from "../capacity.ts";
import { ExpressionText } from "../data/expression.ts";
import { Distribution } from "../distribution.ts";
import { ObjectId } from "../ids.ts";
import { Speed } from "../units.ts";
import { base, objectFamily, PriorityRule, TIMED } from "./common.ts";
import { VEHICLE_PRESET_NUMBERS, VEHICLE_PRESETS } from "./presets/vehicles.ts";

// The fleet family: vehicles that carry entities between objects (docs/simulation-semantics.md,
// "Fleets"). A fleet holds vehicles and takes no connections; a Fleet Transport moves each
// entity from the object feeding it to the one it feeds on a vehicle of its fleet.

/** Speeding up and slowing down, in metres per second squared. */
export const Acceleration = z
  .object({ value: z.number().finite().positive().max(20), unit: z.literal("m/s2") })
  .strict();
export type Acceleration = z.infer<typeof Acceleration>;

/** How a vehicle moves: top speed, and the constant rates it speeds up and brakes at. */
export const Kinematics = z
  .object({ speed: Speed, acceleration: Acceleration, deceleration: Acceleration })
  .strict();
export type Kinematics = z.infer<typeof Kinematics>;

/** Generic vehicle classes (presets/vehicles.ts); a model that needs real figures uses `custom`. */
const VehiclePreset = z.enum(VEHICLE_PRESETS);

const presetKinematics = (preset: z.infer<typeof VehiclePreset>): Kinematics => {
  const n = VEHICLE_PRESET_NUMBERS[preset];
  return {
    speed: { value: n.speed, unit: "m/s" },
    acceleration: { value: n.acceleration, unit: "m/s2" },
    deceleration: { value: n.deceleration, unit: "m/s2" },
  };
};

/** A preset vehicle class, or the vehicle's own numbers. */
export const Vehicle = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("preset"), preset: VehiclePreset }).strict(),
  z.object({ kind: z.literal("custom"), ...Kinematics.shape }).strict(),
]);
export type Vehicle = z.infer<typeof Vehicle>;

/** The numbers a vehicle drives with. */
export const vehicleKinematics = (v: Vehicle): Kinematics =>
  v.kind === "preset"
    ? presetKinematics(v.preset)
    : { speed: v.speed, acceleration: v.acceleration, deceleration: v.deceleration };

/**
 * Where vehicles drive. `network`: only along the layout's networks, by the shortest route.
 * `free`: straight across the floor, around walls and no-go areas. With `zoneControl`, every
 * zone area (and, on networks, every corner) holds one vehicle at a time.
 */
export const Guidance = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("network"), zoneControl: z.boolean().default(false) }).strict(),
  z.object({ kind: z.literal("free"), zoneControl: z.boolean().default(false) }).strict(),
]);
export type Guidance = z.infer<typeof Guidance>;

/**
 * Which waiting request and which free vehicle are paired. Requests are served oldest first,
 * except by `priority` (an entity attribute) or `expression` (highest value first, evaluated per
 * request when a vehicle is free); ties go to the older request. The vehicle is the nearest free
 * one (shortest empty drive), except with `fifo`, which takes the one free longest. `external`
 * asks an outside policy (env.step) and works as `nearestIdle` in ordinary runs.
 */
export const DispatchRule = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("nearestIdle") }).strict(),
  z.object({ kind: z.literal("fifo") }).strict(),
  z.object({ kind: z.literal("priority"), priority: PriorityRule }).strict(),
  z
    .object({ kind: z.literal("expression"), expr: ExpressionText })
    .strict()
    .describe("A number per waiting entity (docs/expressions.md), e.g. due - now; highest first."),
  z.object({ kind: z.literal("external") }).strict(),
]);
export type DispatchRule = z.infer<typeof DispatchRule>;

const Percent = z.number().finite().min(0).max(100);

/**
 * A battery as a charge level in percent. Driving uses `usePerKm` percent per kilometre. A
 * vehicle that finishes a job below `rechargeBelow` drives home, waits for one of `chargers`,
 * and charges to `chargeTo`; it takes no work meanwhile. Charging is linear at `chargeRate`
 * percent per hour up to `taperFrom`, then slows in proportion to the charge still missing.
 */
export const Battery = z
  .object({
    usePerKm: z.number().finite().positive().max(100),
    chargeRate: z.number().finite().positive().max(10_000),
    taperFrom: Percent.min(1).default(80),
    rechargeBelow: Percent.default(20),
    chargeTo: Percent.default(90),
    chargers: z.number().int().min(1).max(1000).default(1),
    initial: Percent.default(100),
  })
  .strict()
  .refine((b) => b.rechargeBelow < b.chargeTo, {
    message: "rechargeBelow must be below chargeTo",
    path: ["rechargeBelow"],
  })
  .refine((b) => b.chargeTo < 100 || b.taperFrom === 100, {
    message: "a tapering charge never reaches 100; set chargeTo below 100 or taperFrom to 100",
    path: ["chargeTo"],
  });
export type Battery = z.infer<typeof Battery>;

/**
 * A set of identical vehicles. They start at the fleet's own place on the floor plan (home),
 * where they park (`parking: "home"`) or wait where they unloaded (`"stay"`), and charge.
 */
export const Fleet = z
  .object({
    ...base,
    kind: z.literal("fleet"),
    vehicles: z.number().int().min(1).max(500),
    loads: z
      .number()
      .int()
      .min(1)
      .max(100)
      .default(1)
      .describe(
        "Entities one vehicle carries at once. It takes up to this many waiting requests, visits their pickups, then their drop-offs, each in request order.",
      ),
    vehicle: Vehicle,
    guidance: Guidance.prefault({ kind: "free" }),
    dispatch: DispatchRule.default({ kind: "nearestIdle" }),
    parking: z.enum(["home", "stay"]).default("home"),
    battery: Battery.optional(),
  })
  .strict();

/**
 * Carries each entity from the object feeding it to the object it feeds on a vehicle of
 * `fleet`: the vehicle drives empty to the pickup, loads (`loadTime`), drives there and unloads
 * (`unloadTime`). The entity stays inside, up to `capacity`, from its request to its drop-off.
 */
const FleetTransport = z
  .object({
    ...base,
    kind: z.literal("fleetTransport"),
    fleet: ObjectId,
    capacity: Capacity.default({ kind: "unbounded" }),
    loadTime: Distribution.optional(),
    unloadTime: Distribution.optional(),
  })
  .strict();

export const FLEET_FAMILY = objectFamily({
  objects: [Fleet, FleetTransport],
  labels: {
    fleet: {
      label: "Fleet",
      summary: "Vehicles (forklifts, AGVs) on a path network or free floor, with dispatch rules.",
      aliases: ["fleet", "transporters", "transporter fleet", "vehicles", "agvs", "amrs"],
      basis: {
        kind: "precedent",
        source:
          "SIMAN TRANSPORTERS element (Pegden, Shannon and Sadowski 1995), a set of vehicles; 'fleet' is plain English",
      },
    },
    fleetTransport: {
      label: "Fleet Transport",
      summary: "Has a fleet vehicle carry each entity to the next object.",
      aliases: ["fleet transport", "fleettransport", "carry", "vehicle move"],
      basis: {
        kind: "precedent",
        source:
          "SIMAN REQUEST/TRANSPORT/FREE blocks (Pegden, Shannon and Sadowski 1995) move an entity on a transporter",
      },
    },
  },
  metrics: {
    fleet: [
      "occupancyMean",
      "occupancyMax",
      "utilizationCalendar",
      "utilizationScheduledAvailable",
      "travelShare",
    ],
    fleetTransport: TIMED,
  },
});
