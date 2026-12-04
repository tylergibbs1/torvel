import { useEffect } from "react";
import { t } from "../locales/t.ts";
import { useModel } from "../state/model-store.ts";
import { useUi } from "../state/ui-store.ts";

/** "<Project> — <Scenario> — Torvel"; the scenario part is left out when it is unknown. */
export function windowTitle(project: string, scenario: string | null): string {
  return [project, scenario, t("app.name")].filter((p) => p !== null && p !== "").join(" — ");
}

/** Keeps `document.title`, and so the desktop window's title, on the open project and scenario. */
export function useWindowTitle(): void {
  const name = useModel((s) => s.project.name);
  const viewing = useModel((s) => s.access.kind === "view");
  const project = viewing ? t("viewer.windowTitle", { project: name }) : name;
  const scenarios = useModel((s) => s.project.scenarios);
  const scenarioId = useUi((s) => s.scenario);
  const scenario = scenarios.find((x) => x.id === scenarioId)?.name ?? null;
  useEffect(() => {
    document.title = windowTitle(project, scenario);
  }, [project, scenario]);
}
