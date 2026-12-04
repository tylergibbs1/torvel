import { fundamentalDiagram, PedScenario, weidmannSpeed } from "@torvel/pedestrian";
import { z } from "zod";
import { defineCommand } from "../command.ts";
import { runPedestrians } from "../movement-run.ts";
import { PedRunResult } from "./movement-results.ts";
import { TrackRequest } from "./movement-shared.ts";

export const pedestrianRun = defineCommand({
  name: "pedestrian.run",
  title: "Run pedestrians",
  use: "Use to simulate people walking through a space (halls, corridors, stations, counters) and get flows, waits, travel times and density.",
  description:
    "Runs a pedestrian scenario to its end and returns the summary: walkers spawned and exited, travel times, service lines and waits, counter-line crossings and the density peak. Walkers follow the social force model (Helbing and Molnár 1995) on shortest-path floor fields around walls; areas are goals, waits, services with a FIFO line, and exits. densityMap adds the time-averaged density grid; track adds keyframed positions (mm) for playback. Same seed, same result, bit for bit. Validation and parameters: docs/movement-models.md.",
  scope: "run",
  effects: { destructive: false, idempotent: true, openWorld: false },
  ui: { label: "Run Pedestrians", icon: "user" },
  input: {
    scenario: PedScenario,
    densityMap: z.boolean().default(false).describe("Include the density grid."),
    track: TrackRequest.optional(),
  },
  output: PedRunResult,
  examples: [
    {
      title: "Ten walkers cross a room",
      input: {
        scenario: {
          duration: { value: 60, unit: "s" },
          walls: [
            [
              [0, 0],
              [20, 0],
              [20, 10],
              [0, 10],
              [0, 0],
            ],
          ],
          areas: [
            {
              id: "door",
              kind: "exit",
              polygon: [
                [18, 4],
                [20, 4],
                [20, 6],
                [18, 6],
              ],
            },
          ],
          sources: [
            {
              id: "entry",
              polygon: [
                [1, 1],
                [4, 1],
                [4, 9],
                [1, 9],
              ],
              arrivals: { kind: "batch", count: 10 },
              route: ["door"],
            },
          ],
        },
      },
    },
  ],
  handler: (input) => runPedestrians(input.scenario, input.densityMap, input.track),
});

export const pedestrianFundamentalDiagram = defineCommand({
  name: "pedestrian.fundamental_diagram",
  title: "Pedestrian fundamental diagram",
  use: "Use to check or calibrate walking parameters: mean speed and flow against density in a looped corridor, next to Weidmann's curve.",
  description:
    "Measures the speed-density relation of the pedestrian model in a straight corridor closed into a loop (the set-up of Zhang et al. 2011): for each density, walkers settle, then their mean speed and specific flow (walkers per metre per second) are measured. weidmann gives the planning curve of Weidmann (1993) at the same density for comparison.",
  scope: "run",
  effects: { destructive: false, idempotent: true, openWorld: false },
  ui: { label: "Fundamental Diagram", icon: "chart-bars" },
  input: {
    densities: z
      .array(z.number().min(0.1).max(5))
      .min(1)
      .max(12)
      .describe("Walkers per m² to measure at."),
    width: z.number().min(1).max(10).default(3).describe("Corridor width, m."),
    seed: z.number().int().nonnegative().max(2_147_483_647).default(1),
  },
  output: z.object({
    points: z.array(
      z
        .object({
          density: z.number(),
          walkers: z.number(),
          speed: z.number().describe("Mean speed, m/s."),
          specificFlow: z.number().describe("Walkers per metre per second."),
          weidmann: z.number().describe("Weidmann's speed at this density, m/s."),
        })
        .strict(),
    ),
  }),
  examples: [{ title: "Three densities", input: { densities: [0.5, 1.5, 3] } }],
  handler: (input) => {
    const points = fundamentalDiagram({
      densities: input.densities,
      width: input.width,
      seed: input.seed,
    });
    const r3 = (x: number) => Math.round(x * 1000) / 1000;
    return {
      points: points.map((p) => ({
        density: r3(p.density),
        walkers: p.walkers,
        speed: r3(p.speed),
        specificFlow: r3(p.specificFlow),
        weidmann: r3(weidmannSpeed(p.density)),
      })),
    };
  },
});
