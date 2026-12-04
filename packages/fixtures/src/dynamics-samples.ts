import { AbmModel } from "@torvel/abm";
import { TorvelError } from "@torvel/contracts";
import { HybridModel } from "@torvel/hybrid";
import { SdModel } from "@torvel/sd";
import bassAdoption from "../samples/bass-adoption/sd.json" with { type: "json" };
import demandLine from "../samples/demand-line/hybrid.json" with { type: "json" };
import segregation from "../samples/segregation/abm.json" with { type: "json" };
import sirAgents from "../samples/sir-agents/abm.json" with { type: "json" };
import sirEpidemic from "../samples/sir-epidemic/sd.json" with { type: "json" };
import type { SampleName } from "./samples.ts";

/**
 * Bundled system dynamics, agent-based and hybrid models. Each is also a reference
 * fixture: `test/dynamics-samples.test.ts` checks it against its hand calculation.
 */
export const MODEL_SAMPLE_NAMES = [
  "bass-adoption",
  "sir-epidemic",
  "sir-agents",
  "segregation",
  "demand-line",
] as const;
export type ModelSampleName = (typeof MODEL_SAMPLE_NAMES)[number];

export type ModelSample = { readonly name: ModelSampleName; readonly description: string } & (
  | { readonly kind: "systemDynamics"; readonly model: SdModel }
  | { readonly kind: "agentBased"; readonly model: AbmModel }
  /** Runs with the process model of the sample project `project` (open it first). */
  | { readonly kind: "hybrid"; readonly model: HybridModel; readonly project: SampleName }
);

const parsed = <T>(name: string, result: { success: true; data: T } | { success: false }): T => {
  if (!result.success) throw new TorvelError("invalid_input", `Sample model ${name} is invalid`);
  return result.data;
};

/** Parses a bundled model sample (the files under `samples/<name>/`). */
export function loadModelSample(name: ModelSampleName): ModelSample {
  switch (name) {
    case "bass-adoption":
      return {
        name,
        kind: "systemDynamics",
        description:
          "A new product spreading through 10 000 households by advertising and word of mouth (Bass 1969).",
        model: parsed(name, SdModel.safeParse(bassAdoption)),
      };
    case "sir-epidemic":
      return {
        name,
        kind: "systemDynamics",
        description:
          "An outbreak among 1000 well-mixed people as stocks and flows (Kermack and McKendrick 1927).",
        model: parsed(name, SdModel.safeParse(sirEpidemic)),
      };
    case "sir-agents":
      return {
        name,
        kind: "agentBased",
        description:
          "The same outbreak with 1000 individual people who meet at random; its mean matches sir-epidemic.",
        model: parsed(name, AbmModel.safeParse(sirAgents)),
      };
    case "segregation":
      return {
        name,
        kind: "agentBased",
        description:
          "Two groups on a 30 × 30 grid; residents move when fewer than 30 % of their neighbours are like them (Schelling 1971).",
        model: parsed(name, AbmModel.safeParse(segregation)),
      };
    case "demand-line":
      return {
        name,
        kind: "hybrid",
        description:
          "A market that orders less while the backlog is long drives the demand-line packing station.",
        model: parsed(name, HybridModel.safeParse(demandLine)),
        project: "demand-line",
      };
  }
}
