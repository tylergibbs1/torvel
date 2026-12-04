import { AbmModel } from "@torvel/abm";
import { loadModelSample, MODEL_SAMPLE_NAMES, SAMPLE_NAMES } from "@torvel/fixtures";
import { HybridModel } from "@torvel/hybrid";
import { SdModel } from "@torvel/sd";
import { z } from "zod";
import { defineCommand } from "../command.ts";

const Sample = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("systemDynamics"), model: SdModel }).strict(),
  z.object({ kind: z.literal("agentBased"), model: AbmModel }).strict(),
  z
    .object({ kind: z.literal("hybrid"), model: HybridModel, project: z.enum(SAMPLE_NAMES) })
    .strict(),
]);

export const sampleModel = defineCommand({
  name: "sample.model",
  title: "Get sample model",
  use: "Use to start from a bundled system dynamics, agent-based or hybrid model instead of writing one.",
  description:
    "Returns a bundled model to pass to sd.run, abm.run or hybrid.run, with what it shows. bass-adoption and sir-epidemic are system dynamics; sir-agents and segregation are agent-based; demand-line is hybrid and runs with the sample project of the same name (sample.open it first).",
  scope: "read",
  ui: { label: "Sample Model", icon: "book" },
  input: { name: z.enum(MODEL_SAMPLE_NAMES) },
  output: z
    .object({ name: z.enum(MODEL_SAMPLE_NAMES), description: z.string(), sample: Sample })
    .strict(),
  examples: [{ title: "SIR epidemic", input: { name: "sir-epidemic" } }],
  handler: ({ name }) => {
    const s = loadModelSample(name);
    const sample =
      s.kind === "hybrid"
        ? { kind: s.kind, model: s.model, project: s.project }
        : s.kind === "systemDynamics"
          ? { kind: s.kind, model: s.model }
          : { kind: s.kind, model: s.model };
    return { name, description: s.description, sample };
  },
});
