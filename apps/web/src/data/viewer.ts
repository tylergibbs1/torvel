import type { Project, ViewerParameter, ViewerState } from "@torvel/contracts";
import type { z } from "zod";

/**
 * A viewer's what-if changes to the parameters the project lets a viewer change (the server's
 * viewer.* commands). They live in the server session: the project is never changed, and runs
 * and experiments of that scenario use them.
 */
export interface ViewerAccess {
  parameters(scenario: string): Promise<ViewerState>;
  /** Value null: back to the saved value. Refused (with the reason) outside a value's range. */
  set(scenario: string, values: Readonly<Record<string, number | null>>): Promise<ViewerState>;
  reset(scenario: string): Promise<void>;
  /** Writes the scenario's changes as a new scenario file; returns where it went. */
  exportScenario(input: {
    readonly from: string;
    readonly id: string;
    readonly name: string;
    readonly path: string;
  }): Promise<string>;
}

/** A viewer parameter as the GUI writes it: plain strings where the parsed one has branded ids. */
export type ViewerParameterInput = z.input<typeof ViewerParameter>;

/**
 * The owner's side: which parameters a viewer may change (viewer.allow and viewer.disallow on
 * the project open for editing). Each change is one server transaction that undo reverts.
 */
export interface ViewerRules {
  /** The server's project as it stands: its viewer parameters and the objects they name. */
  project(): Promise<Project>;
  /** Adds or replaces one; returns the revision it made. Refused when a bound breaks the model. */
  allow(parameter: ViewerParameterInput): Promise<number>;
  disallow(id: string): Promise<number>;
  /** Reverts one of those transactions; returns the revision the revert made. */
  revert(revision: number): Promise<number>;
}
