import { type MetricRef, type Model, metricKey } from "@torvel/contracts";
import { Button, Dialog, Field, Input, SegmentedControl, Select, Switch } from "@torvel/ui";
import { type FormEvent, useId, useState } from "react";
import { t } from "../../../locales/t.ts";
import { useModelStore } from "../../../state/model-store.ts";
import { type Chart, datasetIdOf } from "./edits.ts";
import { metricChoices, metricLabel, metricUnit } from "./labels.ts";
import { addDataset } from "./store.ts";

type Kind = Chart["kind"];

/** Picks what a new chart draws; datasets the model lacks can be added here too. */
export function AddChartDialog({
  model,
  onAdd,
  onClose,
}: {
  model: Model;
  /** Resolves to the server's reason when it refuses, else null. */
  onAdd: (chart: Chart, title: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const formId = useId();
  const datasets = model.datasets ?? [];
  const metrics = metricChoices(model);
  const [kind, setKind] = useState<Kind>(datasets.length > 0 ? "timePlot" : "kpi");
  const [metric, setMetric] = useState(metricKey(metrics[0] ?? SYSTEM_THROUGHPUT));
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [dataset, setDataset] = useState<string>(datasets[0]?.id ?? "");
  const [title, setTitle] = useState("");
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
        const ids = datasets
          .filter((d) => picked.has(d.id))
          .map((d) => d.id)
          .slice(0, 6);
        return ids.length === 0 ? null : { kind, datasets: ids };
      }
      case "histogram": {
        const d = datasets.find((x) => x.id === dataset);
        return d === undefined ? null : { kind, dataset: d.id, bins: 20 };
      }
    }
  })();

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (chart === null || busy) return;
    setBusy(true);
    const reason = await onAdd(chart, title);
    setBusy(false);
    if (reason === null) onClose();
    else setRefused(reason);
  };

  const needsDatasets = (kind === "timePlot" || kind === "histogram") && datasets.length === 0;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("dashboards.add")}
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
            disabled={chart === null || busy}
            data-handle="dashboards:add:submit"
          >
            {t("dashboards.addSubmit")}
          </Button>
        </>
      }
    >
      <form id={formId} className="flex flex-col gap-3 px-4 py-3" onSubmit={onSubmit}>
        <SegmentedControl<Kind>
          value={kind}
          onValueChange={(k) => {
            setKind(k);
            setPicked(new Set());
          }}
          aria-label={t("dashboards.kindLabel")}
          data-handle="dashboards:add:kind"
          fill
          options={[
            { value: "timePlot", label: t("dashboards.kind.timePlot") },
            { value: "histogram", label: t("dashboards.kind.histogram") },
            { value: "kpi", label: t("dashboards.kind.kpi") },
            { value: "bar", label: t("dashboards.kind.bar") },
          ]}
        />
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
        {kind === "timePlot" && datasets.length > 0 && (
          <Choices
            label={t("dashboards.datasets")}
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
              items={datasets.map((d) => ({ value: d.id as string, label: d.name }))}
            />
          </Field>
        )}
        {needsDatasets && (
          <p className="text-12 text-muted-foreground">{t("dashboards.noDatasets")}</p>
        )}
        {(kind === "timePlot" || kind === "histogram") && (
          <NewDataset
            model={model}
            onAdded={(id) => (kind === "histogram" ? setDataset(id) : toggle(id, true))}
          />
        )}
        <Field label={t("dashboards.chartTitle")}>
          <Input
            value={title}
            placeholder={t("dashboards.chartTitlePlaceholder")}
            onChange={(e) => setTitle(e.currentTarget.value)}
          />
        </Field>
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

function Choices({
  label,
  items,
  picked,
  onToggle,
}: {
  label: string;
  /** `disabled` says why an item cannot be picked now. */
  items: readonly { id: string; label: string; disabled?: string }[];
  picked: ReadonlySet<string>;
  onToggle: (id: string, on: boolean) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="pb-1 text-12 text-muted-foreground">{label}</legend>
      {items.map((i) => (
        <div key={i.id} className="flex items-center justify-between gap-3 text-13">
          <span className="flex min-w-0 flex-col">
            <span className="truncate">{i.label}</span>
            {i.disabled !== undefined && !picked.has(i.id) && (
              <span className="text-11 text-faint">{i.disabled}</span>
            )}
          </span>
          <Switch
            checked={picked.has(i.id)}
            onCheckedChange={(on) => onToggle(i.id, on)}
            disabled={i.disabled !== undefined && !picked.has(i.id)}
            aria-label={i.label}
            data-handle={`dashboards:add:pick:${i.id}`}
          />
        </div>
      ))}
    </fieldset>
  );
}

/** A dataset sampled every minute: a name and the expression it records. */
function NewDataset({ model, onAdded }: { model: Model; onAdded: (id: string) => void }) {
  const store = useModelStore();
  const [name, setName] = useState("");
  const [expr, setExpr] = useState("");
  const [refused, setRefused] = useState<string | null>(null);
  const ready = name.trim() !== "" && expr.trim() !== "";
  const add = async () => {
    if (!ready) return;
    const id = datasetIdOf(name, new Set((model.datasets ?? []).map((d) => d.id)));
    const reason = await addDataset(store, {
      id,
      name: name.trim(),
      expr: expr.trim(),
      sample: { kind: "interval", every: { value: 1, unit: "min" } },
    });
    setRefused(reason);
    if (reason === null) {
      setName("");
      setExpr("");
      onAdded(id);
    }
  };
  return (
    <fieldset className="flex flex-col gap-1 surface-card p-3">
      <legend className="px-1 text-12 text-muted-foreground">{t("dashboards.newDataset")}</legend>
      <Field label={t("dashboards.datasetName")}>
        <Input
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          data-handle="dashboards:dataset:name"
        />
      </Field>
      <Field label={t("dashboards.datasetExpr")} hint={t("dashboards.datasetExprHint")}>
        <Input
          mono
          value={expr}
          placeholder={t("dashboards.datasetExprPlaceholder")}
          onChange={(e) => setExpr(e.currentTarget.value)}
          data-handle="dashboards:dataset:expr"
        />
      </Field>
      <div className="flex items-center justify-between gap-3 pt-1">
        {refused === null ? (
          <span />
        ) : (
          <p role="alert" className="text-12 text-danger">
            {refused}
          </p>
        )}
        <Button size="sm" onClick={add} disabled={!ready} data-handle="dashboards:dataset:add">
          {t("dashboards.addDataset")}
        </Button>
      </div>
    </fieldset>
  );
}
