import { TrackLog } from "@torvel/contracts";
import { z } from "zod";

/**
 * What pedestrian.run, traffic.run and movement.run return. Browser-safe (re-exported by
 * `@torvel/commands/wire`): the workspace parses movement.run replies with these.
 */

const Stat = z.object({ count: z.number(), mean: z.number(), max: z.number() }).strict();

export const PedRunResult = z
  .object({
    nowMs: z.number().describe("Model time reached, ms."),
    steps: z.number(),
    spawned: z.number(),
    exited: z.number(),
    inside: z.number().describe("Walkers still in the model at the end."),
    waitingToEnter: z.number().describe("Walkers due who found no free spot at their source."),
    travelTimeS: Stat.describe("Seconds from appearing to leaving, over walkers who left."),
    services: z
      .array(
        z
          .object({
            id: z.string(),
            served: z.number(),
            meanWaitS: z.number(),
            maxWaitS: z.number(),
            maxLine: z.number(),
            line: z.number().describe("Walkers in line at the end."),
          })
          .strict(),
      )
      .readonly(),
    counters: z
      .array(
        z
          .object({
            id: z.string(),
            forward: z.number().describe("Crossings left to right of from → to."),
            backward: z.number(),
            timesMs: z.array(z.number()).readonly(),
          })
          .strict(),
      )
      .readonly(),
    density: z
      .object({
        cell: z.number().describe("Cell edge, m."),
        nx: z.number(),
        ny: z.number(),
        minX: z.number(),
        minY: z.number(),
        peak: z
          .object({ perM2: z.number(), atMs: z.number(), x: z.number(), y: z.number() })
          .strict()
          .describe("The densest cell at any step: walkers per m², when and where."),
        meanPerM2: z
          .array(z.number())
          .optional()
          .describe("Time-averaged walkers per m² per cell, row-major from (minX, minY)."),
      })
      .strict(),
    track: TrackLog.optional(),
  })
  .strict();

export const TrafficRunResult = z
  .object({
    nowMs: z.number().describe("Model time reached, ms."),
    steps: z.number(),
    entered: z.number(),
    exited: z.number(),
    onNetwork: z.number().describe("Vehicles on roads or parked at the end."),
    travelTimeS: z
      .object({ count: z.number(), mean: z.number(), max: z.number() })
      .strict()
      .describe("Seconds from arrival at the source to leaving, over vehicles that left."),
    sources: z
      .array(
        z
          .object({ id: z.string(), waiting: z.number(), maxWaiting: z.number() })
          .strict()
          .describe("Vehicles held at the entry because the first road had no room."),
      )
      .readonly(),
    roads: z
      .array(
        z
          .object({
            id: z.string(),
            maxQueueM: z.number().describe("Longest standing queue back from the road's end, m."),
            maxQueueVehicles: z.number(),
            spillbackS: z.number().describe("Seconds the queue filled the whole road."),
          })
          .strict(),
      )
      .readonly(),
    detectors: z
      .array(
        z
          .object({
            id: z.string(),
            count: z.number(),
            meanSpeed: z.number().describe("m/s at the detector."),
            timesMs: z.array(z.number()).readonly(),
          })
          .strict(),
      )
      .readonly(),
    stops: z
      .array(z.object({ id: z.string(), served: z.number(), maxParked: z.number() }).strict())
      .readonly(),
    track: TrackLog.optional(),
  })
  .strict();

/** movement.run: each part the project draws, run on its own. */
export const MovementRunResult = z
  .object({
    pedestrians: PedRunResult.optional(),
    traffic: TrafficRunResult.optional(),
  })
  .strict();
export type MovementRunResult = z.infer<typeof MovementRunResult>;
