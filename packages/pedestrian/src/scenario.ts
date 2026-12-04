import {
  checkPedestrianSpace,
  PEDESTRIAN_SPACE_SHAPE,
  type PedArea,
  PositiveDuration,
} from "@torvel/contracts";
import { distributionTicks } from "@torvel/model";
import { z } from "zod";

export type { PedArea };

/** A pedestrian space (`@torvel/contracts` movement.ts) with the run's length, seed and step. */
export const PedScenario = z
  .object({
    duration: PositiveDuration,
    seed: z.number().int().nonnegative().max(2_147_483_647).default(1),
    stepMs: z.number().int().min(10).max(100).default(50).describe("Fixed step, ms."),
    ...PEDESTRIAN_SPACE_SHAPE,
  })
  .strict()
  .superRefine((s, ctx) => {
    checkPedestrianSpace(s, ctx);
    if (!s.areas.some((a) => a.kind === "exit"))
      ctx.addIssue({ code: "custom", message: "add an exit area to run", path: ["areas"] });
    if (s.sources.length === 0)
      ctx.addIssue({ code: "custom", message: "add a source to run", path: ["sources"] });
    s.areas.forEach((a, i) => {
      const d = a.kind === "wait" ? a.dwell : a.kind === "service" ? a.serviceTime : null;
      if (d && distributionTicks(d) === null)
        ctx.addIssue({
          code: "custom",
          message: "time too large to represent",
          path: ["areas", i],
        });
    });
  });
export type PedScenario = z.infer<typeof PedScenario>;
export type PedScenarioInput = z.input<typeof PedScenario>;
