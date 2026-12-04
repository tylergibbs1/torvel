import { Alert, AlertDescription, AlertTitle, Button, Icon, Section, Working } from "@torvel/ui";
import { useMemo } from "react";
import type { DynamicsDocument, HybridRunView } from "../../data/dynamics.ts";
import { t } from "../../locales/t.ts";
import { useUi } from "../../state/ui-store.ts";
import { EChart } from "../results/EChart.tsx";
import { OpenLoops } from "./OpenLoops.tsx";
import { MAX_LINES, type PlotLine, timePlotOption } from "./plots.ts";
import { runDynamics, useDynamics } from "./store.ts";

const PLOT_PX = 280;

/** Time plots of the last run: stocks over time, and agents per state for each type. */
export function TimePlots({ doc }: { doc: DynamicsDocument }) {
  const run = useDynamics((s) => s.run);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 px-8 py-6" data-handle="dynamics:plots">
      {run.kind === "idle" && (
        <div className="flex flex-col items-start gap-3">
          <p className="text-13 text-muted-foreground">{t("dynamics.plotsEmpty")}</p>
          <Button size="sm" data-handle="dynamics:run" onClick={() => void runDynamics()}>
            <Icon name="play" size={12} />
            {t("dynamics.run")}
          </Button>
        </div>
      )}
      {run.kind === "running" && <Working label={t("dynamics.running")} />}
      {run.kind === "failed" && (
        <Alert>
          <AlertTitle>{t("dynamics.runFailed")}</AlertTitle>
          <AlertDescription>{run.message}</AlertDescription>
        </Alert>
      )}
      {run.kind === "done" && <Plots doc={doc} view={run.view} />}
    </div>
  );
}

function Plots({ doc, view }: { doc: DynamicsDocument; view: HybridRunView }) {
  const theme = useUi((s) => s.theme);
  const sd = view.first.sd;
  const abm = view.first.abm;
  const model = doc.model.sd;
  const sdLines = useMemo<PlotLine[]>(() => {
    if (sd === null) return [];
    const stocks = new Set(model?.stocks.map((s) => s.name.toLowerCase()) ?? []);
    const all = Object.entries(sd.series).map(([name, values]) => ({ name, values }));
    // Stocks first: they are what a stock-and-flow model is about.
    return [
      ...all.filter((l) => stocks.has(l.name.toLowerCase())),
      ...all.filter((l) => !stocks.has(l.name.toLowerCase())),
    ];
  }, [sd, model]);
  const units = doc.model.sd?.time.units ?? "";
  return (
    <>
      <OpenLoops warnings={view.runs[0]?.warnings ?? []} />
      {sd !== null && (
        <Section title={t("dynamics.plotSd")} data-handle="dynamics:plot-sd">
          <EChart
            option={timePlotOption(theme, sd.times, sdLines, units)}
            height={PLOT_PX}
            label={t("dynamics.plotSd")}
          />
          {sdLines.length > MAX_LINES && (
            <p className="text-12 text-muted-foreground">
              {t("dynamics.notDrawn", {
                names: sdLines
                  .slice(MAX_LINES)
                  .map((l) => l.name)
                  .join(", "),
              })}
            </p>
          )}
        </Section>
      )}
      {abm?.track !== undefined && (
        <div className="flex items-center gap-3">
          <p className="text-13 text-muted-foreground">{t("dynamics.agents.onFloor")}</p>
          <Button
            size="sm"
            variant="secondary"
            data-handle="dynamics:show-agents"
            onClick={() => useUi.getState().setTab("layout")}
          >
            {t("dynamics.agents.show")}
          </Button>
        </div>
      )}
      {abm !== null &&
        Object.entries(abm.counts).map(([type, states]) => (
          <Section key={type} title={t("dynamics.plotAgents", { type })}>
            <EChart
              option={timePlotOption(
                theme,
                abm.times,
                Object.entries(states).map(([name, values]) => ({ name, values })),
                doc.model.abm?.time.units ?? "",
              )}
              height={PLOT_PX}
              label={t("dynamics.plotAgents", { type })}
            />
          </Section>
        ))}
    </>
  );
}
