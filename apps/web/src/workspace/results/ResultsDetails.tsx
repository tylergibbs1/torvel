import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cx,
  Icon,
  Select,
  StateLegend,
} from "@torvel/ui";
import { type ReactNode, useMemo, useState } from "react";
import { type ExperimentResults, UTIL_STATES } from "../../data/types.ts";
import { fmt } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useUi } from "../../state/ui-store.ts";
import { SweepHeatmap } from "../experiments/GridHeatmap.tsx";
import {
  chartSeries,
  replicationMeansHeight,
  replicationMeansOption,
  utilizationOption,
  wipOption,
} from "./charts.ts";
import { useResultsDetails } from "./details-store.ts";
import { EChart } from "./EChart.tsx";
import { type WarmupCheck, warmupCheck } from "./warmup.ts";

/** The utilization chart's segments: the measured states, then idle as the rest to 100%. */
const UTIL_CHART_STATES = [...UTIL_STATES, "idle"] as const;

/**
 * What sits behind the answer, folded by default: where each scenario spends its stations' time,
 * WIP over the run, every replication's cycle time and, for a sweep, the heatmap.
 */
export function ResultsDetails({
  results,
  focus,
}: {
  results: ExperimentResults;
  /** The scenario the station chart opens on: the one the answer is about. */
  focus: string | null;
}) {
  const theme = useUi((s) => s.theme);
  const open = useResultsDetails((s) => s.open);
  const setOpen = useResultsDetails((s) => s.setOpen);
  const [picked, setPicked] = useState<string | null>(null);
  const shown =
    results.scenarios.find((s) => s.scenario === (picked ?? focus)) ??
    results.scenarios[1] ??
    results.scenarios[0];
  const series = useMemo(() => chartSeries(results.scenarios), [results]);
  const wipKpi = results.kpis.find((k) => k.key === "wip");
  const ctKpi = results.kpis.find((k) => k.key === "cycleTime");
  const utilization = useMemo(
    () => (shown ? utilizationOption(theme, shown) : null),
    [shown, theme],
  );
  const wip = useMemo(
    () => (wipKpi ? wipOption(theme, series.shown, wipKpi) : null),
    [theme, series, wipKpi],
  );
  const means = useMemo(
    () => (ctKpi ? replicationMeansOption(theme, series.shown, ctKpi) : null),
    [theme, series, ctKpi],
  );
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="group/details flex flex-col gap-4">
      <CollapsibleTrigger
        render={
          <Button variant="ghost" size="md" className="self-start" data-handle="results:details">
            <Icon
              name="chevron-right"
              className="transition-transform duration-150 ease-out group-data-open/details:rotate-90"
            />
            {t("results.details")}
          </Button>
        }
      />
      <CollapsibleContent className="flex flex-col gap-6">
        <SweepHeatmap results={results} />
        <section className="grid grid-cols-2 gap-4">
          {utilization && shown && (
            <ChartCard
              title={t("results.utilTitleBare")}
              action={
                results.scenarios.length > 1 && (
                  <Select
                    appearance="ghost"
                    aria-label={t("results.scenarioPicker")}
                    value={shown.scenario}
                    onValueChange={setPicked}
                    items={results.scenarios.map((s) => ({ value: s.scenario, label: s.name }))}
                    className="max-w-56 min-w-0"
                  />
                )
              }
              aside={<StateLegend states={UTIL_CHART_STATES} label={(s) => t(`state.${s}`)} />}
            >
              <EChart
                label={t("results.utilTitle", { name: shown.name })}
                height={220}
                option={utilization}
              />
            </ChartCard>
          )}
          {wip && (
            <ChartCard title={t("results.wipTitle")}>
              <EChart label={t("results.wipTitle")} height={220} option={wip} />
              <WarmupNote check={warmupCheck(results.scenarios[0])} />
            </ChartCard>
          )}
          {means && (
            <ChartCard title={t("results.ctTitle")} className="col-span-2">
              <EChart
                label={t("results.ctTitle")}
                height={replicationMeansHeight(series.shown.length)}
                option={means}
              />
              <p className="text-12 text-faint">
                {t("results.ctCaption", { count: results.replications })}
              </p>
            </ChartCard>
          )}
          {series.omitted > 0 && (
            <p className="col-span-2 text-12 text-faint">
              {t("results.chartsOmitted", { count: series.omitted })}
            </p>
          )}
        </section>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Says whether the baseline's WIP had settled when measurement began (MSER-5). */
function WarmupNote({ check }: { check: WarmupCheck | null }) {
  if (check === null) return null;
  return (
    <p className="text-12 text-pretty text-faint tnum" data-handle={`results:warmup:${check.kind}`}>
      {check.kind === "settled"
        ? t("results.warmupSettled")
        : check.kind === "extend"
          ? t("results.warmupExtend", { hours: fmt(check.hours, 1) })
          : t("results.warmupUnsettled")}
    </p>
  );
}

function ChartCard({
  title,
  action,
  aside,
  children,
  className,
}: {
  title: string;
  action?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("flex flex-col gap-2 surface-card p-4", className)}>
      {/* The key sits under the title, so a long title never shares its row and wraps (R22). */}
      <div className="flex flex-col gap-1.5">
        <div className="flex min-h-7 items-center justify-between gap-3">
          <h3 className="text-13 font-medium">{title}</h3>
          {action}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}
