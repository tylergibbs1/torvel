import { PositiveDuration, TorvelError } from "@torvel/contracts";
import { PedScenario } from "@torvel/pedestrian";
import { TrafficScenario } from "@torvel/traffic";
import { z } from "zod";
import { defineCommand, needsProject } from "../command.ts";
import { TrackRequest } from "./movement-shared.ts";
import { PedRunResult, runPedestrians } from "./pedestrian.ts";
import { currentFiles } from "./shared.ts";
import { runTraffic, TrafficRunResult } from "./traffic.ts";

/** Parses a drawn space or network with the run's settings; a gap the drawing left is an error. */
function runnable<T>(schema: z.ZodType<T>, what: string, input: Record<string, unknown>): T {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const first = parsed.error.issues[0];
  throw new TorvelError(
    "invalid_input",
    `The ${what} cannot run yet: ${first?.message ?? "it is incomplete"}.`,
  );
}

export const movementRun = defineCommand({
  name: "movement.run",
  title: "Run movement",
  use: "Use to run the pedestrians and road traffic drawn in the open project (Layout), for playback in Layout and 3D or to read their flows and queues.",
  description:
    "Runs the open project's pedestrian space and road network (layout movement, edited with model.apply set_pedestrian_space and set_road_network) for duration, each on its own: the same results as pedestrian.run and traffic.run, with the density grid and, when track is given, keyframed positions for playback. Fails naming the gap when a drawing cannot run yet (no exit area, no source, a route without a turn).",
  scope: "run",
  effects: { destructive: false, idempotent: true, openWorld: false },
  ui: { label: "Run Movement", icon: "play" },
  enabled: needsProject,
  input: {
    duration: PositiveDuration,
    seed: z.number().int().nonnegative().max(2_147_483_647).default(1),
    track: TrackRequest.optional(),
  },
  output: z
    .object({
      pedestrians: PedRunResult.optional(),
      traffic: TrafficRunResult.optional(),
    })
    .strict(),
  examples: [
    { title: "Ten minutes", input: { duration: { value: 10, unit: "min" } } },
    {
      title: "With playback",
      input: { duration: { value: 5, unit: "min" }, track: { sampleMs: 500 } },
    },
  ],
  handler: (input, { session }) => {
    const movement = currentFiles(session).layout.movement;
    if (!movement?.pedestrians && !movement?.traffic)
      throw new TorvelError(
        "invalid_input",
        "This project has no pedestrians or roads yet. Draw them in Layout or set them with model.apply.",
      );
    const run = { duration: input.duration, seed: input.seed };
    const pedestrians = movement.pedestrians
      ? runPedestrians(
          runnable(PedScenario, "pedestrian space", { ...movement.pedestrians, ...run }),
          true,
          input.track,
        )
      : undefined;
    const traffic = movement.traffic
      ? runTraffic(
          runnable(TrafficScenario, "road network", { ...movement.traffic, ...run }),
          input.track,
        )
      : undefined;
    return { ...(pedestrians ? { pedestrians } : {}), ...(traffic ? { traffic } : {}) };
  },
});
