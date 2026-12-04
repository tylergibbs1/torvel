import {
  checkRoadNetwork,
  PositiveDuration,
  ROAD_NETWORK_SHAPE,
  roadLength,
  type VehicleTypeSpec,
} from "@torvel/contracts";
import { distributionTicks } from "@torvel/model";
import { z } from "zod";

export { roadLength, type VehicleTypeSpec };

/** A road network (`@torvel/contracts` movement.ts) with the run's length, seed and step. */
export const TrafficScenario = z
  .object({
    duration: PositiveDuration,
    seed: z.number().int().nonnegative().max(2_147_483_647).default(1),
    stepMs: z.number().int().min(20).max(500).default(100).describe("Fixed step, ms."),
    ...ROAD_NETWORK_SHAPE,
  })
  .strict()
  .superRefine((s, ctx) => {
    checkRoadNetwork(s, ctx);
    if (s.roads.length === 0)
      ctx.addIssue({ code: "custom", message: "add a road to run", path: ["roads"] });
    if (s.sources.length === 0)
      ctx.addIssue({ code: "custom", message: "add a source to run", path: ["sources"] });
    s.stops.forEach((st, i) => {
      if (distributionTicks(st.dwell) === null)
        ctx.addIssue({ code: "custom", message: "dwell too large", path: ["stops", i, "dwell"] });
    });
  });
export type TrafficScenario = z.infer<typeof TrafficScenario>;
export type TrafficScenarioInput = z.input<typeof TrafficScenario>;
