import { z } from "zod";

/** Which keyframed positions a movement run returns, for playback or plotting. */
export const TrackRequest = z
  .object({
    sampleMs: z
      .number()
      .int()
      .min(50)
      .max(60_000)
      .default(1000)
      .describe("Keyframe interval, ms; rounded to a whole number of steps."),
    fromMs: z.number().int().nonnegative().default(0),
    toMs: z.number().int().nonnegative().optional().describe("Default: the end of the run."),
    maxRows: z
      .number()
      .int()
      .min(1)
      .max(2_000_000)
      .default(200_000)
      .describe("Positions kept at most; later frames are dropped and complete is false."),
  })
  .strict()
  .describe("Return each agent's position (mm) every sampleMs; interpolate between frames.");
export type TrackRequest = z.infer<typeof TrackRequest>;
