import type { Model } from "@torvel/contracts";
import { Button, Field, Input, Switch } from "@torvel/ui";
import { useState } from "react";
import { t } from "../../../locales/t.ts";
import { useModelStore } from "../../../state/model-store.ts";
import { type Axes, datasetIdOf } from "./edits.ts";
import { addDataset } from "./store.ts";

/** A list of switches: what a chart draws, several at once. */
export function Choices({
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

/** The axis fields as typed: titles and a y range, each blank to follow the data. */
export interface AxesDraft {
  readonly xTitle: string;
  readonly yTitle: string;
  readonly yMin: string;
  readonly yMax: string;
}

export const axesDraft = (a: Axes | undefined): AxesDraft => ({
  xTitle: a?.xTitle ?? "",
  yTitle: a?.yTitle ?? "",
  yMin: a?.yMin === undefined ? "" : String(a.yMin),
  yMax: a?.yMax === undefined ? "" : String(a.yMax),
});

/** The axes a draft sets, or why it cannot be saved. */
export function parseAxes(
  d: AxesDraft,
):
  | { readonly ok: true; readonly axes: Axes | undefined }
  | { readonly ok: false; readonly reason: string } {
  const number = (s: string) => (s.trim() === "" ? undefined : Number(s));
  const yMin = number(d.yMin);
  const yMax = number(d.yMax);
  if (
    (yMin !== undefined && !Number.isFinite(yMin)) ||
    (yMax !== undefined && !Number.isFinite(yMax))
  )
    return { ok: false, reason: t("dashboards.axes.notNumber") };
  if (yMin !== undefined && yMax !== undefined && yMin >= yMax)
    return { ok: false, reason: t("dashboards.axes.order") };
  const axes: Axes = {
    ...(d.xTitle.trim() === "" ? {} : { xTitle: d.xTitle.trim() }),
    ...(d.yTitle.trim() === "" ? {} : { yTitle: d.yTitle.trim() }),
    ...(yMin === undefined ? {} : { yMin }),
    ...(yMax === undefined ? {} : { yMax }),
  };
  return { ok: true, axes: Object.keys(axes).length === 0 ? undefined : axes };
}

export function AxesFields({
  draft,
  onChange,
  problem,
}: {
  draft: AxesDraft;
  onChange: (next: AxesDraft) => void;
  problem: string | null;
}) {
  const set = (key: keyof AxesDraft) => (e: { currentTarget: { value: string } }) =>
    onChange({ ...draft, [key]: e.currentTarget.value });
  return (
    <fieldset className="grid grid-cols-2 gap-x-3 gap-y-2">
      <legend className="pb-1 text-12 text-muted-foreground">{t("dashboards.axes.legend")}</legend>
      <Field label={t("dashboards.axes.xTitle")}>
        <Input
          value={draft.xTitle}
          placeholder={t("dashboards.axes.auto")}
          onChange={set("xTitle")}
          data-handle="dashboards:axes:xTitle"
        />
      </Field>
      <Field label={t("dashboards.axes.yTitle")}>
        <Input
          value={draft.yTitle}
          placeholder={t("dashboards.axes.auto")}
          onChange={set("yTitle")}
          data-handle="dashboards:axes:yTitle"
        />
      </Field>
      <Field label={t("dashboards.axes.yMin")}>
        <Input
          inputMode="decimal"
          value={draft.yMin}
          placeholder={t("dashboards.axes.auto")}
          onChange={set("yMin")}
          data-handle="dashboards:axes:yMin"
        />
      </Field>
      <Field label={t("dashboards.axes.yMax")}>
        <Input
          inputMode="decimal"
          value={draft.yMax}
          placeholder={t("dashboards.axes.auto")}
          onChange={set("yMax")}
          data-handle="dashboards:axes:yMax"
        />
      </Field>
      {problem !== null && (
        <p role="alert" className="col-span-2 text-12 text-danger">
          {problem}
        </p>
      )}
    </fieldset>
  );
}

/** A dataset sampled every minute: a name and the expression it records. */
export function NewDataset({ model, onAdded }: { model: Model; onAdded: (id: string) => void }) {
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
