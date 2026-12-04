import type { DynamicsDocument, HybridIssue } from "@torvel/hybrid";
import type { DynamicsOpInput, HybridRunView } from "./server/protocol.ts";

export type { DynamicsDocument, DynamicsOpInput, HybridIssue, HybridRunView };
export type SdModel = NonNullable<DynamicsDocument["model"]["sd"]>;
export type AbmModel = NonNullable<DynamicsDocument["model"]["abm"]>;
export type AgentType = AbmModel["agentTypes"][number];

/** The project's dynamics document as the server holds it now. */
export interface DynamicsState {
  readonly revision: number;
  readonly document: DynamicsDocument;
  readonly issues: readonly HybridIssue[];
}

/**
 * The project's system dynamics and agent-based parts. Every change is one
 * dynamics.apply on the server (one undo step), so the canvases, the CLI and
 * agents edit the same document the same way.
 */
export interface DynamicsAccess {
  get(): Promise<DynamicsState>;
  /** One dynamics.apply; the revision it made, for undo. */
  apply(
    ops: readonly DynamicsOpInput[],
  ): Promise<{ readonly revision: number; readonly issues: readonly HybridIssue[] }>;
  /** Reverts one past transaction (history.revert); returns the revision the revert made. */
  revert(revision: number): Promise<number>;
  /** Runs the process model with the stored parts once (hybrid.run) and returns its series. */
  run(): Promise<HybridRunView>;
}
