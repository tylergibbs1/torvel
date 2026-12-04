import type { ScenarioRef, ViewerParameterId } from "@torvel/contracts";
import type { ViewerValues } from "@torvel/model";

/**
 * A viewer's changes to the project's viewer parameters, per scenario. It lives in the session
 * only: the project is never touched, and opening another project starts it empty. Values are
 * checked against the project's ranges by the viewer commands before they get here.
 */
export class ViewerOverlay {
  private readonly values = new Map<ScenarioRef, Map<ViewerParameterId, number>>();

  get current(): ViewerValues {
    return this.values;
  }

  get isEmpty(): boolean {
    return this.values.size === 0;
  }

  set(scenario: ScenarioRef, id: ViewerParameterId, value: number): void {
    const forScenario = this.values.get(scenario) ?? new Map<ViewerParameterId, number>();
    forScenario.set(id, value);
    this.values.set(scenario, forScenario);
  }

  /** Back to the saved value. */
  unset(scenario: ScenarioRef, id: ViewerParameterId): void {
    const forScenario = this.values.get(scenario);
    forScenario?.delete(id);
    if (forScenario?.size === 0) this.values.delete(scenario);
  }

  /** Every change in `scenario`, or in all scenarios. */
  clear(scenario?: ScenarioRef): void {
    if (scenario === undefined) this.values.clear();
    else this.values.delete(scenario);
  }
}
