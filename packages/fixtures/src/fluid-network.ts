import type { ProjectInput } from "@torvel/contracts";
import { chain, exponential, project, seconds } from "./dsl.ts";

// A fluid network that uses every fluid object and draws random numbers in three places (truck
// loads, arrivals, a valve's opening): the conservation tests and the cross-runtime golden run it.

type Objects = NonNullable<ProjectInput["model"]>["objects"];
const L = (value: number) => ({ value, unit: "L" }) as const;
const lps = (value: number) => ({ value, unit: "L/s" }) as const;
const pipe = (id: string, rate: number, extra: object = {}) => ({
  kind: "pipe" as const,
  id,
  name: id,
  maxRate: lps(rate),
  ...extra,
});
const valve = (id: string, rate: number, control: object = { kind: "fixed", opening: 1 }) => ({
  kind: "valve" as const,
  id,
  name: id,
  maxRate: lps(rate),
  control,
});

/**
 * Trucks with random loads discharge into a buffer tank; a random-opening valve and a blender
 * draw from it and from a water supply; bags are filled from the blend. Thresholds switch a
 * valve. Everything that can move fluid moves here.
 */
export const FLUID_NETWORK: ProjectInput = project(
  "mixed fluid network",
  {
    entityTypes: [
      { id: "truck", name: "Truck", attributes: { load: { type: "number", default: 0 } } },
      { id: "bag", name: "Bag", attributes: { fill: { type: "number", default: 0 } } },
    ],
    objects: [
      {
        kind: "source",
        id: "trucks",
        name: "Trucks",
        entityType: "truck",
        interarrival: exponential(40),
        assign: [{ attribute: "load", value: { kind: "expression", expr: "uniform(200, 900)" } }],
      },
      {
        kind: "discharger",
        id: "unload",
        name: "Unload",
        amount: { kind: "attribute", attribute: "load", unit: "L" },
        rate: lps(25),
        product: "concentrate",
      },
      { kind: "sink", id: "gone", name: "Gone" },
      pipe("p_in", 30),
      {
        kind: "tank",
        id: "buffer",
        name: "Buffer",
        capacity: L(1500),
        thresholds: [
          { kind: "high", level: L(1200), actions: [{ valve: "v_out", opening: 1 }] },
          { kind: "low", level: L(300), actions: [{ valve: "v_out", opening: 0.2 }] },
        ],
      },
      valve("v_out", 12),
      { kind: "bulkSupply", id: "water", name: "Water", product: "water", rate: lps(40) },
      valve("v_w", 30, { kind: "expression", expr: "uniform(0.3, 1)" }),
      {
        kind: "blender",
        id: "mix",
        name: "Mix",
        product: "drink",
        recipe: [
          { input: "v_out", parts: 1 },
          { input: "v_w", parts: 3 },
        ],
      },
      pipe("p_mix", 50, { line: { volume: L(80), product: "drink" } }),
      { kind: "tank", id: "store", name: "Store", capacity: L(600) },
      pipe("p_fill", 20),
      pipe("p_spill", 5, { priority: -1 }),
      { kind: "bulkDrain", id: "spill", name: "Spill" },
      {
        kind: "source",
        id: "bags",
        name: "Bags",
        entityType: "bag",
        interarrival: exponential(15),
      },
      {
        kind: "filler",
        id: "fill",
        name: "Fill",
        amount: L(120),
        rate: lps(15),
        amountAttribute: "fill",
      },
      { kind: "sink", id: "packed", name: "Packed" },
    ] as Objects,
    connections: [
      ...chain("trucks", "unload", "gone"),
      ...chain("unload", "p_in", "buffer", "v_out", "mix"),
      ...chain("water", "v_w", "mix"),
      ...chain("mix", "p_mix", "store", "p_fill", "fill"),
      ...chain("store", "p_spill", "spill"),
      ...chain("bags", "fill", "packed"),
    ],
  },
  { horizon: seconds(3600) },
);
