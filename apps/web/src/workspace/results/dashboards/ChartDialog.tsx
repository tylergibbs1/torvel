import { type MetricRef, type Model, metricKey } from "@torvel/contracts";
import { Button, Dialog, Field, Input, Select } from "@torvel/ui";
import { type FormEvent, useId, useState } from "react";
import { t } from "../../../locales/t.ts";
import { AxesFields, axesDraft, Choices, NewDataset, parseAxes } from "./chart-fields.tsx";
import type { Chart, ChartDraft, Item } from "./edits.ts";
import { metricChoices, metricLabel, metricUnit } from "./labels.ts";

type Kind = Chart["kind"];

/** Kinds drawn on axes: these take axis titles and a y range. */
const PLOTTED: ReadonlySet<Kind> = new Set(["timePlot", "histogram", "stacked", "scatter"]);
/** Kinds that draw datasets, so offer to add one. */
const OF_DATASETS: ReadonlySet<Kind> = PLOTTED;

const KINDS: readonly Kind[] = ["timePlot", "stacked", "scatter", "histogram", "kpi", "bar"];

/** Picks what a chart draws, new or (with `initial`) one already on the dashboard. */
export function ChartDialog({
  model,
  initial,
  onSave,
  onClose,
}: {
  model: Model;
  initial?: Item;
  /** Resolves to the server's reason when it refuses, else null. */
  onSave: (draft: ChartDraft) => Promise<string | null>;
  onClose: () => void;
}) {
  const formId = useId();
  const datasets = model.datasets ?? [];
  const metrics = metricChoices(model);
  const start = initial?.chart;
  const [kind, setKind] = useState<Kind>(start?.kind ?? (datasets.length > 0 ? "timePlot" : "kpi"));
  const [metric, setMetric] = useState(
    metricKey(start?.kind === "kpi" ? start.metric : (metrics[0] ?? SYSTEM_THROUGHPUT)),
  );
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => pickedOf(start));
  const [dataset, setDataset] = useState<string>(
    start?.kind === "histogram" ? start.dataset : (datasets[0]?.id ?? ""),
  );
  const [x, setX] = useState<string>(start?.kind === "scatter" ? start.x : (datasets[0]?.id ?? ""));
  const [y, setY] = useState<string>(start?.kind === "scatter" ? start.y : (datasets[1]?.id ?? ""));
  const [title, setTitle] = useState(initial?.title ?? "");
  const [axes, setAxes] = useState(() => axesDraft(initial?.axes));
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const byKey = new Map(metrics.map((m) => [metricKey(m), m]));
  const firstBar = metrics.find((m) => picked.has(metricKey(m)));
  const barUnit = firstBar === undefined ? null : metricUnit(firstBar, {});
  const toggle = (key: string, on: boolean) =>
    setPicked((s) => {
      const next = new Set(s);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const pickedDatasets = (most: number) =>
    datasets
      .filter((d) => picked.has(d.id))
      .map((d) => d.id)
      .slice(0, most);

  const chart = ((): Chart | null => {
    switch (kind) {
      case "kpi": {
        const ref = byKey.get(metric);
        return ref === undefined ? null : { kind, metric: ref };
      }
      case "bar": {
        const refs = metrics.filter((m) => picked.has(metricKey(m))).slice(0, 12);
        return refs.length === 0 ? null : { kind, metrics: refs };
      }
      case "timePlot": {
        const ids = pickedDatasets(6);
        return ids.length === 0 ? null : { kind, datasets: ids };
      }
      case "stacked": {
        const ids = pickedDatasets(6);
        return ids.length < 2 ? null : { kind, datasets: ids };
      }
      case "histogram": {
        const d = datasets.find((v) => v.id === dataset);
        const bins = start?.kind === "histogram" ? start.bins : 20;
        return d === undefined ? null : { kind, dataset: d.id, bins };
      }
      case "scatter": {
        const a = datasets.find((v) => v.id === x);
        const b = datasets.find((v) => v.id === y);
        return a === undefined || b === undefined || a.id === b.id
          ? null
          : { kind, x: a.id, y: b.id };
      }
    }
  })();
  const parsedAxes = PLOTTED.has(kind) ? parseAxes(axes) : ({ ok: true, axes: undefined } as const);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (chart === null || !parsedAxes.ok || busy) return;
    setBusy(true);
    const reason = await onSave({ chart, title, axes: parsedAxes.axes });
    setBusy(false);
    if (reason === null) onClose();
    else setRefused(reason);
  };

  const needsDatasets =
    OF_DATASETS.has(kind) && datasets.length < (kind === "scatter" || kind === "stacked" ? 2 : 1);
  const datasetItems = datasets.map((d) => ({ value: d.id as string, label: d.name }));
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={initial === undefined ? t("dashboards.add") : t("dashboards.editChart")}
      description={t("dashboards.addDescription")}
      className="sm:max-w-120"
      footer={
        <>
          <Button size="md" onClick={onClose}>
            {t("unsaved.cancel")}
          </Button>
          <Button
            size="md"
            variant="primary"
            type="submit"
            form={formId}
            disabled={chart === null || !parsedAxes.ok || busy}
            data-handle="dashboards:add:submit"
          >
            {initial === undefined ? t("dashboards.addSubmit") : t("dashboards.saveChart")}
          </Button>
        </>
      }
    >
      <form id={formId} className="flex flex-col gap-3 px-4 py-3" onSubmit={onSubmit}>
        <Field label={t("dashboards.kindLabel")}>
          <Select<Kind>
            value={kind}
            onValueChange={(k) => {
              setKind(k);
              setPicked(new Set());
            }}
            aria-label={t("dashboards.kindLabel")}
            data-handle="dashboards:add:kind"
            items={KINDS.map((k) => ({ value: k, label: t(KIND_LABEL[k]) }))}
          />
        </Field>
        {kind === "kpi" && (
          <Field label={t("dashboards.metric")}>
            <Select
              value={metric}
              onValueChange={setMetric}
              aria-label={t("dashboards.metric")}
              data-handle="dashboards:add:metric"
              items={metrics.map((m) => ({ value: metricKey(m), label: metricLabel(m, model) }))}
            />
          </Field>
        )}
        {kind === "bar" && (
          <Choices
            label={t("dashboards.metrics")}
            items={metrics.map((m) => ({
              id: metricKey(m),
              label: metricLabel(m, model),
              // Bars share one scale: once one is picked, only metrics of its unit join it.
              ...(barUnit === null || metricUnit(m, {}) === barUnit
                ? {}
                : { disabled: t("dashboards.otherUnit") }),
            }))}
            picked={picked}
            onToggle={toggle}
          />
        )}
        {(kind === "timePlot" || kind === "stacked") && datasets.length > 0 && (
          <Choices
            label={kind === "stacked" ? t("dashboards.stackedDatasets") : t("dashboards.datasets")}
            items={datasets.map((d) => ({ id: d.id, label: d.name }))}
            picked={picked}
            onToggle={toggle}
          />
        )}
        {kind === "histogram" && datasets.length > 0 && (
          <Field label={t("dashboards.dataset")}>
            <Select
              value={dataset}
              onValueChange={setDataset}
              aria-label={t("dashboards.dataset")}
              items={datasetItems}
            />
          </Field>
        )}
        {kind === "scatter" && datasets.length > 1 && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("dashboards.scatterX")}>
              <Select
                value={x}
                onValueChange={setX}
                aria-label={t("dashboards.scatterX")}
                data-handle="dashboards:add:x"
                items={datasetItems}
              />
            </Field>
            <Field label={t("dashboards.scatterY")}>
              <Select
                value={y}
                onValueChange={setY}
                aria-label={t("dashboards.scatterY")}
                data-handle="dashboards:add:y"
                items={datasetItems}
              />
            </Field>
            {x === y && (
              <p className="col-span-2 text-12 text-muted-foreground">
                {t("dashboards.scatterSame")}
              </p>
            )}
          </div>
        )}
        {needsDatasets && (
          <p className="text-12 text-muted-foreground">
            {kind === "scatter" || kind === "stacked"
              ? t("dashboards.needTwoDatasets")
              : t("dashboards.noDatasets")}
          </p>
        )}
        {OF_DATASETS.has(kind) && (
          <NewDataset
            model={model}
            onAdded={(id) =>
              kind === "histogram"
                ? setDataset(id)
                : kind === "scatter"
                  ? setY(id)
                  : toggle(id, true)
            }
          />
        )}
        <Field label={t("dashboards.chartTitle")}>
          <Input
            value={title}
            placeholder={t("dashboards.chartTitlePlaceholder")}
            onChange={(e) => setTitle(e.currentTarget.value)}
            data-handle="dashboards:add:title"
          />
        </Field>
        {PLOTTED.has(kind) && (
          <AxesFields
            draft={axes}
            onChange={setAxes}
            problem={parsedAxes.ok ? null : parsedAxes.reason}
          />
        )}
        {refused !== null && (
          <p role="alert" className="text-12 text-danger">
            {refused}
          </p>
        )}
      </form>
    </Dialog>
  );
}

const SYSTEM_THROUGHPUT: MetricRef = { scope: "system", metric: "throughputPerHour" };

const KIND_LABEL = {
  timePlot: "dashboards.kind.timePlot",
  stacked: "dashboards.kind.stacked",
  scatter: "dashboards.kind.scatter",
  histogram: "dashboards.kind.histogram",
  kpi: "dashboards.kind.kpi",
  bar: "dashboards.kind.bar",
} as const satisfies Record<Kind, string>;

/** What an existing chart has switched on: its bar metrics or plotted datasets. */
function pickedOf(chart: Chart | undefined): ReadonlySet<string> {
  switch (chart?.kind) {
    case "bar":
      return new Set(chart.metrics.map(metricKey));
    case "timePlot":
    case "stacked":
      return new Set(chart.datasets);
    default:
      return new Set();
  }
}
