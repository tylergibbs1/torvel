import { z } from "zod";
import { ObjectId, ScenarioRef } from "./ids.ts";

export const ViewerParameterId = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]{0,63}$/,
    'Viewer parameter id must be a lowercase slug: a letter, then letters, digits or "_"',
  )
  .brand<"ViewerParameterId">();
export type ViewerParameterId = z.infer<typeof ViewerParameterId>;

/** The values a viewer may give a parameter. Bounds are inclusive. */
export const ViewerRange = z
  .object({
    kind: z.literal("number"),
    min: z.number(),
    max: z.number(),
    integer: z.boolean().default(false),
    unit: z.string().trim().min(1).max(16).optional(),
  })
  .strict()
  .refine((r) => r.min <= r.max, { message: "min must not exceed max", path: ["max"] })
  .refine((r) => !r.integer || (Number.isInteger(r.min) && Number.isInteger(r.max)), {
    message: "an integer parameter needs integer bounds",
    path: ["min"],
  });
export type ViewerRange = z.infer<typeof ViewerRange>;

/**
 * One model field a viewer (a project opened read-only) may change, within `range`, in the
 * scenarios listed (every scenario when omitted). Viewer changes never touch the project: they
 * live in the session and can be exported as a new scenario.
 */
export const ViewerParameter = z
  .object({
    id: ViewerParameterId,
    label: z.string().trim().min(1).max(120),
    description: z.string().max(500).optional(),
    objectId: ObjectId,
    path: z.array(z.string().min(1)).min(1),
    range: ViewerRange,
    scenarios: z.array(ScenarioRef).min(1).optional(),
  })
  .strict()
  .refine((p) => p.path[0] !== "id" && p.path[0] !== "kind", {
    message: "a viewer parameter cannot change an object's id or kind",
    path: ["path"],
  });
export type ViewerParameter = z.infer<typeof ViewerParameter>;

/** Whether `value` is one a viewer may set for this parameter. */
export function inViewerRange(range: ViewerRange, value: number): boolean {
  return (
    Number.isFinite(value) &&
    value >= range.min &&
    value <= range.max &&
    (!range.integer || Number.isInteger(value))
  );
}

/** Whether a viewer may change the parameter while looking at `scenario`. */
export const viewerParameterApplies = (p: ViewerParameter, scenario: ScenarioRef): boolean =>
  p.scenarios === undefined || p.scenarios.includes(scenario);

/** One viewer parameter as a viewer sees it in a scenario (viewer.parameters, viewer.set). */
export const ViewerParameterState = z
  .object({
    id: ViewerParameterId,
    label: z.string(),
    description: z.string().optional(),
    objectId: z.string(),
    path: z.array(z.string()),
    range: ViewerRange,
    saved: z.number().nullable().describe("The value in the saved project, in this scenario."),
    savedIn: z
      .enum(["project", "scenario"])
      .describe(
        "Where the saved value comes from: the project itself, or the scenario's own change to this field.",
      ),
    value: z.number().nullable().describe("The value runs use now: the viewer's, else saved."),
    changed: z.boolean(),
    lastRun: z
      .number()
      .nullable()
      .describe(
        "The value the latest run started with when that run was of this scenario; null when the latest run was of another scenario or none has started since the project opened.",
      ),
  })
  .strict();
export type ViewerParameterState = z.infer<typeof ViewerParameterState>;

export const ViewerState = z
  .object({
    access: z.enum(["edit", "view"]),
    scenario: ScenarioRef,
    parameters: z.array(ViewerParameterState),
  })
  .strict();
export type ViewerState = z.infer<typeof ViewerState>;
