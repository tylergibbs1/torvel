import { type Dashboard, type Estimate, type Model, metricKey } from "@torvel/contracts";
import { Card, cx, Icon, IconButton, Menu, type MenuEntry, Stat, type ThemeName } from "@torvel/ui";
import { useMemo } from "react";
import type { RunAnalysis } from "../../../data/analysis.ts";
import { fmt } from "../../../lib/format.ts";
import { t } from "../../../locales/t.ts";
import { useUi } from "../../../state/ui-store.ts";
import { type ChartOption, EChart } from "../EChart.tsx";
import {
  barOption,
  bins,
  histogramOption,
  type PlotLine,
  plotLine,
  timePlotOption,
} from "./dashboard-charts.ts";
import { metricLabel, metricUnit } from "./labels.ts";
import { overRun, scatterOption, scatterPairs, stackedOption, withAxes } from "./xy-charts.ts";

export type Item = Dashboard["items"][number];
type Chart = Item["chart"];

/** What a tile can ask of its dashboard; each is one undoable edit. */
export interface TileActions {
  readonly edit: () => void;
  readonly setWidth: (width: 1 | 2 | 3) => void;
  readonly move: (by: -1 | 1) => void;
  readonly remove: () => void;
}

const SPAN = { 1: "md:col-span-1", 2: "md:col-span-2", 3: "md:col-span-3" } as const;
const CHART_HEIGHT = 220;

const half = (e: Estimate | undefined) => (e?.kind === "interval" ? e.ci.halfWidth : null);
const meanOf = (e: Estimate | undefined) => (e === undefined || e.kind === "empty" ? null : e.mean);

function datasetName(model: Model, id: string): string {
  return model.datasets?.find((d) => d.id === id)?.name ?? id;
}

/** The tile's heading: its own title, else what it draws. */
export function tileTitle(item: Item, model: Model): string {
  if (item.title !== undefined) return item.title;
  const c = item.chart;
  switch (c.kind) {
    case "kpi":
      return metricLabel(c.metric, model);
    case "timePlot":
      return c.datasets.map((d) => datasetName(model, d)).join(", ");
    case "histogram":
      return t("dashboards.histogramOf", { name: datasetName(model, c.dataset) });
    case "bar":
      return t("dashboards.barsTitle");
    case "stacked":
      return c.datasets.map((d) => datasetName(model, d)).join(" + ");
    case "scatter":
      return t("dashboards.scatterTitle", {
        y: datasetName(model, c.y),
        x: datasetName(model, c.x),
      });
  }
}

/** The datasets a chart draws; none for KPIs and bars. */
function datasetsOf(chart: Chart): readonly string[] {
  switch (chart.kind) {
    case "timePlot":
    case "stacked":
      return chart.datasets;
    case "histogram":
      return [chart.dataset];
    case "scatter":
      return [chart.x, chart.y];
    default:
      return [];
  }
}

export function DashboardTile({
  item,
  index,
  count,
  model,
  run,
  actions,
}: {
  item: Item;
  index: number;
  count: number;
  model: Model;
  run: RunAnalysis;
  actions: TileActions;
}) {
  const title = tileTitle(item, model);
  const entries: MenuEntry[] = [
    { label: t("dashboards.editChart"), icon: <Icon name="edit" />, onSelect: actions.edit },
    { kind: "separator" },
    {
      kind: "radio",
      label: t("dashboards.width.one"),
      checked: item.width === 1,
      onSelect: () => actions.setWidth(1),
    },
    {
      kind: "radio",
      label: t("dashboards.width.two"),
      checked: item.width === 2,
      onSelect: () => actions.setWidth(2),
    },
    {
      kind: "radio",
      label: t("dashboards.width.three"),
      checked: item.width === 3,
      onSelect: () => actions.setWidth(3),
    },
    { kind: "separator" },
    {
      label: t("dashboards.moveEarlier"),
      icon: <Icon name="chevron-left" />,
      onSelect: () => actions.move(-1),
      ...(index === 0 ? { disabled: { reason: t("dashboards.firstAlready") } } : {}),
    },
    {
      label: t("dashboards.moveLater"),
      icon: <Icon name="chevron-right" />,
      onSelect: () => actions.move(1),
      ...(index === count - 1 ? { disabled: { reason: t("dashboards.lastAlready") } } : {}),
    },
    { kind: "separator" },
    {
      label: t("dashboards.removeChart"),
      icon: <Icon name="trash" />,
      danger: true,
      onSelect: actions.remove,
    },
  ];
  return (
    <Card
      className={cx("flex min-w-0 flex-col gap-3 p-4", SPAN[item.width])}
      data-handle={`dashboards:tile:${item.id}`}
    >
      <div className="flex items-start justify-between gap-2">
        <h4 className="min-w-0 text-13 font-medium text-pretty">{title}</h4>
        <Menu
          align="end"
          trigger={
            <IconButton
              icon={<Icon name="more" />}
              size="sm"
              label={t("dashboards.chartActions", { name: title })}
              data-handle={`dashboards:tile:${item.id}:menu`}
            />
          }
          entries={entries}
        />
      </div>
      <TileBody item={item} title={title} model={model} run={run} />
    </Card>
  );
}

function TileBody({
  item,
  title,
  model,
  run,
}: {
  item: Item;
  title: string;
  model: Model;
  run: RunAnalysis;
}) {
  const chart = item.chart;
  const theme = useUi((s) => s.theme);
  const option = useMemo(() => {
    const drawn = chartOption(chart, title, model, run, theme);
    if (drawn === null) return null;
    const overTime = chart.kind === "timePlot" || chart.kind === "stacked";
    const live = run.live;
    return withAxes(
      live !== undefined && overTime ? overRun(drawn, live.horizonSeconds / 3600) : drawn,
      item.axes,
    );
  }, [chart, item.axes, model, run, theme, title]);

  if (chart.kind === "kpi") {
    const e = run.metrics[metricKey(chart.metric)];
    const h = half(e);
    const live = run.live;
    if (live !== undefined)
      return (
        <Stat
          label={t("dashboards.kpiSoFar", { time: fmt(live.atSeconds / 3600, 2) })}
          value={fmt(meanOf(e), 2)}
          unit={metricUnit(chart.metric, run.statisticUnits)}
          detail={
            e !== undefined
              ? t("dashboards.liveDetail")
              : chart.metric.scope === "statistic"
                ? t("dashboards.afterWarmup")
                : t("dashboards.atEnd")
          }
        />
      );
    return (
      <Stat
        label={t("dashboards.kpiAcross", { count: run.replications })}
        value={fmt(meanOf(e), 2)}
        unit={metricUnit(chart.metric, run.statisticUnits)}
        detail={
          h === null ? t("dashboards.noInterval") : t("dashboards.interval", { half: fmt(h, 2) })
        }
      />
    );
  }
  if (option === null && run.live !== undefined) {
    return (
      <p
        className="flex items-center text-12 text-pretty text-muted-foreground"
        style={{ minHeight: CHART_HEIGHT }}
      >
        {t("dashboards.liveNoPoints")}
      </p>
    );
  }
  if (option === null) {
    const missing = datasetsOf(chart).filter((id) => (run.datasets[id] ?? []).length === 0);
    return (
      <p
        className="flex items-center text-12 text-pretty text-muted-foreground"
        style={{ minHeight: CHART_HEIGHT }}
      >
        {t("dashboards.notRecorded", {
          name: missing.map((d) => datasetName(model, d)).join(", "),
        })}
      </p>
    );
  }
  const changeOnly =
    (chart.kind === "timePlot" || chart.kind === "stacked") &&
    chart.datasets.some((id) => run.datasets[id]?.[0]?.sampling === "change");
  const scaled =
    chart.kind === "bar" &&
    new Set(chart.metrics.map((ref) => metricUnit(ref, run.statisticUnits))).size > 1;
  return (
    <div className="flex flex-col gap-1">
      <EChart option={option} height={CHART_HEIGHT} label={title} />
      {changeOnly && <p className="text-11 text-faint">{t("dashboards.changeNote")}</p>}
      {scaled && <p className="text-11 text-faint">{t("dashboards.barsScaled")}</p>}
    </div>
  );
}

function chartOption(
  chart: Chart,
  title: string,
  model: Model,
  run: RunAnalysis,
  theme: ThemeName,
): ChartOption | null {
  switch (chart.kind) {
    case "kpi":
      return null;
    case "timePlot": {
      const lines = chart.datasets
        .map((id) => plotLine(datasetName(model, id), run.datasets[id] ?? []))
        .filter((l): l is PlotLine => l !== null);
      return lines.length === 0 ? null : timePlotOption(theme, lines);
    }
    case "histogram": {
      const all = run.datasets[chart.dataset] ?? [];
      return all.length === 0 ? null : histogramOption(theme, title, bins(all, chart.bins ?? 20));
    }
    case "bar":
      return barOption(
        theme,
        chart.metrics.map((ref) => {
          const e = run.metrics[metricKey(ref)];
          return {
            label: metricLabel(ref, model),
            mean: meanOf(e),
            half: half(e),
            unit: metricUnit(ref, run.statisticUnits),
          };
        }),
      );
    case "stacked": {
      const lines = chart.datasets
        .map((id) => plotLine(datasetName(model, id), run.datasets[id] ?? []))
        .filter((l): l is PlotLine => l !== null);
      return lines.length === 0 ? null : stackedOption(theme, lines);
    }
    case "scatter": {
      const xs = run.datasets[chart.x] ?? [];
      const ys = run.datasets[chart.y] ?? [];
      if (xs.length === 0 || ys.length === 0) return null;
      return scatterOption(theme, scatterPairs(xs, ys), {
        x: datasetName(model, chart.x),
        y: datasetName(model, chart.y),
      });
    }
  }
}
