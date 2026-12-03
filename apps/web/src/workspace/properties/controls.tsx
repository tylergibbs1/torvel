import { IconButton, NumberInput, Pressable, SegmentedControl, Select, Switch } from "@unbuilt/ui";
import { Minus, Plus } from "lucide-react";
import type { ReactNode } from "react";
import type { Distribution } from "../../data/distribution.ts";
import type {
  BlockOfKind,
  Capacity,
  Duration,
  ModelDocument,
  ResourceNeed,
} from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useUi } from "../../state/ui-store.ts";
import { BlockIcon } from "../BlockIcon.tsx";
import { CapacityField, DistributionField, DurationField } from "./fields.tsx";

export interface ControlProps<V> {
  value: V;
  /** Absent for read-only fields (no toCommand). */
  onChange: ((v: V) => void) | undefined;
  label: string;
  handle: string;
  doc: ModelDocument;
}

/** A property editor for values of type V. Forms pair it with fromModel/toCommand. */
export interface Control<V> {
  render(props: ControlProps<V>): ReactNode;
}

const noop = () => undefined;

export const distribution = (): Control<Distribution> => ({
  render: ({ value, onChange, label, handle }) => (
    <div data-handle={handle}>
      <DistributionField label={label} value={value} onChange={onChange ?? noop} />
    </div>
  ),
});

export const duration = (): Control<Duration> => ({
  render: ({ value, onChange, label, handle }) => (
    <div data-handle={handle}>
      <DurationField label={label} value={value} onChange={onChange ?? noop} />
    </div>
  ),
});

export const capacity = (unit?: () => string): Control<Capacity> => ({
  render: ({ value, onChange, label, handle }) => (
    <div data-handle={handle}>
      <CapacityField
        label={label}
        value={value}
        onChange={onChange ?? noop}
        {...(unit ? { unit: unit() } : {})}
      />
    </div>
  ),
});

export interface NumberOptions {
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  unit?: () => string;
}

export const number = (o: NumberOptions = {}): Control<number> => ({
  render: ({ value, onChange, label, handle }) => (
    <NumberInput
      aria-label={label}
      data-handle={handle}
      value={value}
      {...(o.min !== undefined ? { min: o.min } : {})}
      {...(o.max !== undefined ? { max: o.max } : {})}
      {...(o.step !== undefined ? { step: o.step } : {})}
      {...(o.integer ? { integer: true } : {})}
      {...(o.unit ? { unit: o.unit() } : {})}
      disabled={!onChange}
      onChange={onChange ?? noop}
    />
  ),
});

export interface ChoiceOption<T extends string> {
  value: T;
  label: () => string;
}

export const choice = <const T extends string>(
  options: readonly ChoiceOption<T>[],
  style: "select" | "segmented" = "select",
): Control<T> => ({
  render: ({ value, onChange, label, handle }) => {
    const items = options.map((o) => ({ value: o.value, label: o.label() }));
    return style === "segmented" ? (
      <SegmentedControl<T>
        aria-label={label}
        data-handle={handle}
        value={value}
        onValueChange={onChange ?? noop}
        options={items}
      />
    ) : (
      <Select<T>
        aria-label={label}
        data-handle={handle}
        value={value}
        onValueChange={onChange ?? noop}
        items={items}
      />
    );
  },
});

export const toggle = (): Control<boolean> => ({
  render: ({ value, onChange, label, handle }) => (
    <div className="flex h-7 items-center justify-end">
      <Switch
        aria-label={label}
        data-handle={handle}
        checked={value}
        onCheckedChange={onChange ?? noop}
      />
    </div>
  ),
});

/** Read-only text, e.g. a derived description. */
export const text = (): Control<string> => ({
  render: ({ value, handle }) => (
    <div className="flex min-h-7 items-center text-12 text-muted-foreground" data-handle={handle}>
      {value}
    </div>
  ),
});

/** Read-only list of blocks that link to this one; each chip selects its block. */
export const blockLinks = (empty: () => string): Control<readonly BlockOfKind<"processor">[]> => ({
  render: ({ value, handle }) => (
    <div className="flex min-h-7 flex-wrap items-center gap-1" data-handle={handle}>
      {value.length === 0 && <span className="text-12 text-faint">{empty()}</span>}
      {value.map((u) => (
        <Pressable
          key={u.id}
          variant="chip"
          onClick={() => useUi.getState().select([u.id])}
          data-handle={`${handle}:${u.id}`}
        >
          {u.name}
        </Pressable>
      ))}
    </div>
  ),
});

/** Seize/release list for a Service: one row per pool with a quantity. */
export const resources = (): Control<readonly ResourceNeed[]> => ({
  render: ({ value, onChange, handle, doc }) => {
    const set = onChange ?? noop;
    const pools = doc.order
      .map((id) => doc.blocks[id])
      .filter((b): b is BlockOfKind<"resourcePool"> => b?.kind === "resourcePool");
    const unused = pools.filter((p) => !value.some((r) => r.pool === p.id));
    return (
      <div className="flex flex-col gap-2" data-handle={handle}>
        {value.length === 0 && <p className="text-12 text-faint">{t("props.noResources")}</p>}
        {value.map((r, i) => {
          const pool = doc.blocks[r.pool];
          return (
            <div key={r.pool} className="flex items-center gap-2">
              <span className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-control bg-surface-2 px-2 text-13 edge">
                <BlockIcon kind="resourcePool" className="size-3.5 text-faint" />
                <span className="truncate">
                  {pool?.name ?? <span className="text-danger">{t("props.missingPool")}</span>}
                </span>
              </span>
              <NumberInput
                aria-label={t("props.resourceQty", { name: pool?.name ?? r.pool })}
                className="w-20"
                value={r.quantity}
                min={1}
                integer
                unit={t("props.times")}
                onChange={(quantity) =>
                  set(value.map((x, j) => (j === i ? { ...x, quantity } : x)))
                }
              />
              <IconButton
                size="sm"
                label={t("props.removeResource")}
                icon={<Minus />}
                onClick={() => set(value.filter((_, j) => j !== i))}
              />
            </div>
          );
        })}
        {unused.length > 0 && (
          <Select<string>
            aria-label={t("props.addResource")}
            appearance="ghost"
            value=""
            placeholder={t("props.addResource")}
            onValueChange={(id) => {
              const pool = unused.find((p) => p.id === id);
              if (pool) set([...value, { pool: pool.id, quantity: 1 }]);
            }}
            items={unused.map((p) => ({ value: p.id, label: p.name }))}
            leading={<Plus className="size-3.5 text-faint" />}
            className="self-start text-12 text-muted-foreground"
          />
        )}
      </div>
    );
  },
});
