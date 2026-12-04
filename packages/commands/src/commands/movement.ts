import { PositiveDuration } from "@torvel/contracts";
import { z } from "zod";
import { defineCommand, needsProject } from "../command.ts";
import { drawnMovement, runDrawnMovement } from "../movement-run.ts";
import { MovementRunResult } from "./movement-results.ts";
import { TrackRequest } from "./movement-shared.ts";
import { currentFiles } from "./shared.ts";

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
  output: MovementRunResult,
  examples: [
    { title: "Ten minutes", input: { duration: { value: 10, unit: "min" } } },
    {
      title: "With playback",
      input: { duration: { value: 5, unit: "min" }, track: { sampleMs: 500 } },
    },
  ],
  handler: (input, { session }) =>
    runDrawnMovement(drawnMovement(currentFiles(session).layout), input),
});
