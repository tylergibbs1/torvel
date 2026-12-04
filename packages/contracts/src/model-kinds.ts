import { z } from "zod";

/**
 * The kinds of model Torvel runs. A process model is the project's flowchart; system
 * dynamics and agent-based models run through their own commands (packages/sd,
 * packages/abm), and with the open project through packages/hybrid (docs/hybrid-time.md).
 */
export const ModelKind = z.enum(["process", "systemDynamics", "agentBased"]);
export type ModelKind = z.infer<typeof ModelKind>;

export interface ModelKindInfo {
  /** The canvas that edits this kind. */
  readonly canvas: "flowchart" | "stockAndFlow" | "statechart";
  /** Whether the workbench has that canvas yet; "pending" kinds are CLI and MCP only. */
  readonly editor: "built" | "pending";
  /** Commands that build, check and run this kind (each must exist in the registry). */
  readonly commands: readonly `${string}.${string}`[];
}

/** One entry per kind; adding a kind without its entry fails to compile. */
export const MODEL_KINDS = {
  process: {
    canvas: "flowchart",
    editor: "built",
    commands: ["model.apply", "model.validate", "simulation.start"],
  },
  systemDynamics: {
    canvas: "stockAndFlow",
    editor: "pending",
    commands: [
      "sd.validate",
      "sd.run",
      "sd.convert",
      "hybrid.validate",
      "hybrid.run",
      "dynamics.get",
      "dynamics.apply",
    ],
  },
  agentBased: {
    canvas: "statechart",
    editor: "pending",
    commands: [
      "abm.validate",
      "abm.run",
      "hybrid.validate",
      "hybrid.run",
      "dynamics.get",
      "dynamics.apply",
    ],
  },
} as const satisfies Record<ModelKind, ModelKindInfo>;
