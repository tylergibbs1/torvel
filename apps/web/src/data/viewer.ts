import type { ViewerState } from "@torvel/contracts";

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
