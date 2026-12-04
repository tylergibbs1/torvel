import { TrackLog } from "@torvel/contracts";
import { TrafficScenario, TrafficSimulation } from "@torvel/traffic";
import { z } from "zod";
import { defineCommand } from "../command.ts";
import { TrackRequest } from "./movement-shared.ts";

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

export const trafficRun = defineCommand({
  name: "traffic.run",
  title: "Run road traffic",
  use: "Use to simulate vehicles on a road network (lanes, junctions, signals, give-way and stop lines, curb stops, parking lots) and get queues, delays and counts.",
  description:
    "Runs a road traffic scenario to its end and returns the summary: vehicles entered and exited, travel times, entry backlogs, the longest queue on each road and how long it spilled back, detector counts and speeds, and stop usage. Drivers follow the Intelligent Driver Model (Treiber, Hennecke and Helbing 2000) and change lanes with MOBIL (Kesting, Treiber and Helbing 2007); yield and stop lines use gap acceptance. Lane 0 is the rightmost. track adds keyframed vehicle positions (mm; lane -1 inside a junction) for playback. Same seed, same result, bit for bit. Validation and parameters: docs/movement-models.md.",
  scope: "run",
  effects: { destructive: false, idempotent: true, openWorld: false },
  ui: { label: "Run Traffic", icon: "network" },
  input: { scenario: TrafficScenario, track: TrackRequest.optional() },
  output: TrafficRunResult,
  examples: [
    {
      title: "A signalised approach",
      input: {
        scenario: {
          duration: { value: 10, unit: "min" },
          roads: [
            {
              id: "approach",
              points: [
                [0, 0],
                [300, 0],
              ],
              lanes: 2,
              end: { kind: "signal", signal: "lights" },
            },
            {
              id: "onward",
              points: [
                [310, 0],
                [600, 0],
              ],
              lanes: 2,
            },
          ],
          turns: [{ from: "approach", to: "onward" }],
          signals: [
            {
              id: "lights",
              phases: [
                { roads: ["approach"], green: 30 },
                { roads: ["onward"], green: 30 },
              ],
            },
          ],
          sources: [{ id: "arrivals", perHour: 900, routes: [{ roads: ["approach", "onward"] }] }],
          detectors: [{ id: "line", road: "approach", at: 300 }],
        },
      },
    },
  ],
  handler: (input) => runTraffic(input.scenario, input.track),
});

/** Runs a traffic scenario to its end; the track log only when asked. */
export function runTraffic(
  scenario: TrafficScenario,
  want: TrackRequest | undefined,
): z.infer<typeof TrafficRunResult> {
  const sim = new TrafficSimulation(
    scenario,
    want ? { trackSampleMs: want.sampleMs, trackCapacity: want.maxRows } : {},
  );
  const result = sim.run();
  const track = want ? sim.trackLog(want.fromMs, want.toMs) : null;
  return { ...result, ...(track ? { track } : {}) };
}
