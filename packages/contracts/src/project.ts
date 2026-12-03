import { z } from "zod";
import { Model } from "./model.ts";
import { RunSettings } from "./run.ts";
import { Scenario } from "./scenario.ts";

export const PROJECT_SCHEMA_VERSION = 1;

/** Contents of `project.json`: the semantic model, its scenarios and default run settings. */
export const Project = z
  .object({
    schemaVersion: z.literal(PROJECT_SCHEMA_VERSION),
    name: z.string().trim().min(1).max(120),
    description: z.string().max(4000).optional(),
    model: Model,
    scenarios: z.array(Scenario).default([]),
    runSettings: RunSettings,
  })
  .strict();
export type Project = z.infer<typeof Project>;
/** Authoring shape (defaults optional, ids plain strings). Parse with `Project.parse`. */
export type ProjectInput = z.input<typeof Project>;
