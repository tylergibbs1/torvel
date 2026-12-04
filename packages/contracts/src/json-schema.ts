import { z } from "zod";
import { ExperimentDefinition, ExperimentResult } from "./experiment.ts";
import { Layout } from "./layout/index.ts";
import { ReplicationResult } from "./metrics.ts";
import { Project } from "./project.ts";
import { RunManifest, RunSettings } from "./run.ts";
import { SimSnapshot, Trace } from "./snapshot.ts";
import { ValidationIssue } from "./validation.ts";

const PUBLISHED = {
  project: Project,
  layout: Layout,
  runSettings: RunSettings,
  runManifest: RunManifest,
  replicationResult: ReplicationResult,
  snapshot: SimSnapshot,
  trace: Trace,
  validationIssue: ValidationIssue,
  experimentDefinition: ExperimentDefinition,
  experimentResult: ExperimentResult,
} as const;

export type PublishedSchemaName = keyof typeof PUBLISHED;

/** JSON Schema (draft 2020-12) for each published document, describing accepted input. */
export function generateJsonSchemas(): Record<PublishedSchemaName, Record<string, unknown>> {
  const out = {} as Record<PublishedSchemaName, Record<string, unknown>>;
  for (const [name, schema] of Object.entries(PUBLISHED) as [PublishedSchemaName, z.ZodType][]) {
    out[name] = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Record<
      string,
      unknown
    >;
  }
  return out;
}
