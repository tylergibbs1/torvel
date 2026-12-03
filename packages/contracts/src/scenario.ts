import { z } from "zod";
import { ObjectId, ScenarioId } from "./ids.ts";

/**
 * Sets one field of one model object. `path` walks into the object
 * (e.g. `["processTime", "mean"]`). The patched model is parsed again, so a
 * patch can never produce an invalid model.
 */
export const ParameterPatch = z
  .object({
    objectId: ObjectId,
    path: z.array(z.string().min(1)).min(1),
    value: z.json(),
  })
  .strict()
  .refine((p) => p.path[0] !== "id" && p.path[0] !== "kind", {
    message: "patches cannot change an object's id or kind",
    path: ["path"],
  });
export type ParameterPatch = z.infer<typeof ParameterPatch>;

export const Scenario = z
  .object({
    id: ScenarioId,
    name: z.string().trim().min(1).max(120),
    description: z.string().max(2000).optional(),
    patches: z.array(ParameterPatch).default([]),
  })
  .strict();
export type Scenario = z.infer<typeof Scenario>;
