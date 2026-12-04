import { numberBounds, PathId } from "@torvel/contracts";
import {
  BoundedInput,
  Icon,
  IconButton,
  NumberInput,
  Pressable,
  SegmentedControl,
  Select,
  Tooltip,
} from "@torvel/ui";
import type { ReactNode } from "react";
import {
  type Distribution,
  formatDistribution,
  formatTiming,
  type Timing,
} from "../../data/distribution.ts";
import { docScope } from "../../data/expression.ts";
import type {
  Block,
  BlockKind,
  BlockOfKind,
  BomLine,
  Capacity,
  Duration,
  ModelDocument,
  ObjectId,
  ResourceNeed,
  Setup,
} from "../../data/types.ts";
import { trimmed } from "../../lib/format.ts";
import { type PlainMessageId, t } from "../../locales/t.ts";
import { useUi } from "../../state/ui-store.ts";
import { BlockIcon } from "../BlockIcon.tsx";
import { ChangeoverGrid } from "./ChangeoverGrid.tsx";
import { DistributionField, DurationField, TimingField } from "./fields.tsx";

/**
 * A unit is a catalogue entry under `unit.`, so a field can only name a real unit ("true",
 * "parallel" or "×" cannot be written here; the locale test checks the catalogue side).
 */
export type FieldUnit = Extract<PlainMessageId, `unit.${string}`>;

export interface ControlProps<V> {
  value: V;
  onChange: (v: V) => void;
  label: string;
  handle: string;
  doc: ModelDocument;
}

/**
 * A property editor for values of type V. `render` is the editable control; `display` is the
 * same value as plain text for a read-only row. Forms pair it with fromModel/toCommand.
 */
export interface Control<V> {
  render(props: ControlProps<V>): ReactNode;
  display(value: V, doc: ModelDocument): ReactNode;
}

export const distribution = (): Control<Distribution> => ({
  render: ({ value, onChange, label, handle }) => (
    <div data-handle={handle}>
      <DistributionField label={label} value={value} onChange={onChange} />
    </div>
  ),
  display: (value) => formatDistribution(value),
});

/** A Delay or Service time, which may be an expression computed per entity. */
export const timing = (): Control<Timing> => ({
  render: ({ value, onChange, label, handle, doc }) => (
    <div data-handle={handle}>
      <TimingField label={label} value={value} onChange={onChange} scope={docScope(doc)} />
    </div>
  ),
  display: (value) => formatTiming(value),
});

export const duration = (): Control<Duration> => ({
  render: ({ value, onChange, label, handle }) => (
    <div data-handle={handle}>
      <DurationField label={label} value={value} onChange={onChange} />
    </div>
  ),
  display: (value) => `${trimmed(value.value)} ${value.unit}`,
});

export interface BoundedOptions {
  unit?: FieldUnit;
  /** Smallest limit. Queue capacity allows 0: no waiting room. */
  min?: number;
}

export const bounded = (o: BoundedOptions = {}): Control<Capacity> => ({
  render: ({ value, onChange, label, handle }) => (
    <BoundedInput
      aria-label={label}
      data-handle={handle}
      value={value}
      onChange={onChange}
      min={o.min ?? 1}
      labels={{ unlimited: t("bounded.unlimited") }}
      {...(o.unit ? { unit: t(o.unit) } : {})}
    />
  ),
  display: (value) =>
    value.kind === "unbounded"
      ? t("bounded.unlimited")
      : `${value.value}${o.unit ? ` ${t(o.unit)}` : ""}`,
});

/** What a number field accepts. Fields stored in the model take it from the contract. */
export interface NumberRange {
  readonly integer: boolean;
  readonly min: number | null;
  readonly max: number | null;
}

/** The contract's bounds for a model number; an exclusive bound has no inclusive form, so it is refused. */
export function contractRange(schema: Parameters<typeof numberBounds>[0]): NumberRange {
  const b = numberBounds(schema);
  if (b.above !== null)
    throw new Error("exclusive bound: give the field an explicit range inside it");
  return { integer: b.integer, min: b.min, max: b.max };
}

export interface NumberOptions {
  step?: number;
  unit?: FieldUnit;
}

export const number = (
  range: NumberRange,
  o: NumberOptions = {},
): Control<number> & { range: NumberRange } => ({
  range,
  render: ({ value, onChange, label, handle }) => (
    <NumberInput
      aria-label={label}
      data-handle={handle}
      value={value}
      {...(range.min !== null ? { min: range.min } : {})}
      {...(range.max !== null ? { max: range.max } : {})}
      {...(o.step !== undefined ? { step: o.step } : {})}
      {...(range.integer ? { integer: true } : {})}
      {...(o.unit ? { unit: t(o.unit) } : {})}
      onChange={onChange}
    />
  ),
  display: (value) => `${trimmed(value)}${o.unit ? ` ${t(o.unit)}` : ""}`,
});

export interface ChoiceOption<T extends string> {
  value: T;
  label: () => string;
}

export const choice = <const T extends string>(
  options: readonly ChoiceOption<T>[],
  style: "select" | "segmented" = "select",
): Control<T> & { options: readonly ChoiceOption<T>[]; style: "select" | "segmented" } => ({
  options,
  style,
  render: ({ value, onChange, label, handle }) => {
    const items = options.map((o) => ({ value: o.value, label: o.label() }));
    return style === "segmented" ? (
      <SegmentedControl<T>
        aria-label={label}
        data-handle={handle}
        fill
        value={value}
        onValueChange={onChange}
        options={items}
      />
    ) : (
      <Select<T>
        aria-label={label}
        data-handle={handle}
        value={value}
        onValueChange={onChange}
        items={items}
      />
    );
  },
  display: (value) => options.find((o) => o.value === value)?.label() ?? value,
});

/**
 * A floor path to follow, or none. Only paths whose id the model accepts as a path id are
 * offered, so a choice made here always compiles.
 */
export const floorPath = (none: () => string): Control<string | null> => {
  const NONE = "";
  const offered = (doc: ModelDocument) =>
    doc.layout.paths.filter((p) => PathId.safeParse(p.id).success);
  return {
    render: ({ value, onChange, label, handle, doc }) => (
      <Select<string>
        aria-label={label}
        data-handle={handle}
        value={value ?? NONE}
        onValueChange={(v) => onChange(v === NONE ? null : v)}
        items={[
          { value: NONE, label: none() },
          ...offered(doc).map((p) => ({ value: p.id, label: p.name || p.id })),
        ]}
      />
    ),
    display: (value, doc) =>
      value === null ? none() : (doc.layout.paths.find((p) => p.id === value)?.name ?? value),
  };
};

/** Blocks that link to this one, each selecting its block. Read-only by nature. */
export const blockLinks = (empty: () => string): Control<readonly Block[]> => {
  const links = (value: readonly Block[], handle?: string) =>
    value.length === 0 ? (
      <span className="text-faint">{empty()}</span>
    ) : (
      <span className="flex flex-wrap items-center gap-1" data-handle={handle}>
        {value.map((u) => (
          <Pressable
            key={u.id}
            variant="chip"
            onClick={() => useUi.getState().select([u.id])}
            {...(handle ? { "data-handle": `${handle}:${u.id}` } : {})}
          >
            {u.name}
          </Pressable>
        ))}
      </span>
    );
  return {
    render: ({ value, handle }) => links(value, handle),
    display: (value) => links(value),
  };
};

/** Seize/release list for a Service: one row per pool with a quantity. */
export const resources = (): Control<readonly ResourceNeed[]> => ({
  render: ({ value, onChange, handle, doc }) => {
    const pools = doc.order
      .map((id) => doc.blocks[id])
      .filter((b): b is BlockOfKind<"resourcePool"> => b?.kind === "resourcePool");
    const unused = pools.filter((p) => !value.some((r) => r.pool === p.id));
    const add = (
      <Select<string>
        aria-label={t("props.addResource")}
        value=""
        placeholder={t("props.addResource")}
        disabled={unused.length === 0}
        onValueChange={(id) => {
          const pool = unused.find((p) => p.id === id);
          if (pool) onChange([...value, { pool: pool.id, quantity: 1 }]);
        }}
        items={unused.map((p) => ({ value: p.id, label: p.name }))}
        leading={<Icon name="plus" className="text-faint" />}
        data-handle={`${handle}:add`}
      />
    );
    return (
      <div className="flex flex-col gap-1" data-handle={handle}>
        {value.map((r, i) => {
          const pool = doc.blocks[r.pool];
          const name = pool?.name ?? t("props.missingPool");
          return (
            <div key={r.pool} data-reveal-scope className="flex items-center gap-1">
              {pool ? (
                <div className="min-w-0 flex-1">
                  <Select<ObjectId>
                    aria-label={t("props.resourcePool", { name })}
                    value={r.pool}
                    onValueChange={(id) =>
                      onChange(value.map((x, j) => (j === i ? { ...x, pool: id } : x)))
                    }
                    items={[pool, ...unused].map((p) => ({ value: p.id, label: p.name }))}
                    leading={<BlockIcon kind="resourcePool" className="text-faint" />}
                    data-handle={`${handle}:${r.pool}:pool`}
                  />
                </div>
              ) : (
                <span className="flex h-7 min-w-0 flex-1 items-center gap-2 text-13">
                  <BlockIcon kind="resourcePool" className="text-faint" />
                  <span className="truncate text-danger">{name}</span>
                </span>
              )}
              <NumberInput
                aria-label={t("props.resourceQty", { name })}
                className="w-16"
                value={r.quantity}
                min={1}
                integer
                onChange={(quantity) =>
                  onChange(value.map((x, j) => (j === i ? { ...x, quantity } : x)))
                }
              />
              <Tooltip content={t("props.removeResource", { name })}>
                <IconButton
                  size="sm"
                  data-reveal
                  label={t("props.removeResource", { name })}
                  icon={<Icon name="trash" />}
                  onClick={() => onChange(value.filter((_, j) => j !== i))}
                />
              </Tooltip>
            </div>
          );
        })}
        {(pools.length === 0 || unused.length > 0) && add}
      </div>
    );
  },
  display: (value, doc) =>
    value.length === 0
      ? t("props.noResources")
      : value.map((r) => `${doc.blocks[r.pool]?.name ?? r.pool} ${r.quantity}`).join(", "),
});

/** Changeover times between entity types, as a table. */
export const changeovers = (): Control<Setup> => ({
  render: ({ value, onChange, handle, doc }) =>
    doc.entityTypes.length === 0 ? (
      <span className="block text-12 text-muted-foreground">{t("props.setupNoTypes")}</span>
    ) : (
      <ChangeoverGrid value={value} onChange={onChange} types={doc.entityTypes} handle={handle} />
    ),
  display: (value) => t("props.changeoverCount", { count: value.changeovers.length }),
});

const NONE = "";

/** One of the model's schedules, or none (null), which `none` names ("Always on"). */
export const scheduleChoice = (none: () => string): Control<string | null> => ({
  render: ({ value, onChange, label, handle, doc }) => (
    <Select<string>
      aria-label={label}
      data-handle={handle}
      value={value ?? NONE}
      onValueChange={(id) => onChange(id === NONE ? null : id)}
      items={[
        { value: NONE, label: none() },
        ...doc.schedules.map((s) => ({ value: s.id, label: s.name })),
      ]}
    />
  ),
  display: (value, doc) =>
    value === null ? none() : (doc.schedules.find((s) => s.id === value)?.name ?? value),
});

/** Any block of the model, by name. */
export const blockChoice = (): Control<ObjectId> => ({
  render: ({ value, onChange, label, handle, doc }) => (
    <Select<string>
      aria-label={label}
      data-handle={handle}
      value={value}
      onValueChange={(id) => onChange(id as ObjectId)}
      items={doc.order.flatMap((id) => {
        const b = doc.blocks[id];
        return b ? [{ value: id as string, label: b.name }] : [];
      })}
    />
  ),
  display: (value, doc) => doc.blocks[value]?.name ?? value,
});

/** A block of one kind, by name, or none yet (null), which `none` names. */
export const kindChoice = (kind: BlockKind, none: () => string): Control<ObjectId | null> => ({
  render: ({ value, onChange, label, handle, doc }) => (
    <Select<string>
      aria-label={label}
      data-handle={handle}
      value={value ?? NONE}
      onValueChange={(id) => onChange(id === NONE ? null : (id as ObjectId))}
      items={[
        { value: NONE, label: none() },
        ...doc.order.flatMap((id) => {
          const b = doc.blocks[id];
          return b?.kind === kind ? [{ value: id as string, label: b.name }] : [];
        }),
      ]}
    />
  ),
  display: (value, doc) => (value === null ? none() : (doc.blocks[value]?.name ?? value)),
});

const typeName = (doc: ModelDocument, id: string) =>
  doc.entityTypes.find((x) => x.id === id)?.name ?? id;

/** One of the model's entity types, or none yet (null), which `none` names. */
export const entityTypeChoice = (none: () => string): Control<string | null> => ({
  render: ({ value, onChange, label, handle, doc }) => (
    <Select<string>
      aria-label={label}
      data-handle={handle}
      value={value ?? NONE}
      onValueChange={(id) => onChange(id === NONE ? null : id)}
      items={[
        { value: NONE, label: none() },
        ...doc.entityTypes.map((x) => ({ value: x.id, label: x.name })),
      ]}
    />
  ),
  display: (value, doc) => (value === null ? none() : typeName(doc, value)),
});

/** A Match's key with the two types it pairs, which decide the attributes offered. */
export interface MatchKey {
  readonly types: readonly [string | null, string | null];
  readonly key: string | null;
}

/** An attribute both chosen types define, or none (pair in arrival order). */
export const matchKey = (): Control<MatchKey> => ({
  render: ({ value, onChange, label, handle, doc }) => {
    const attrs = value.types.map(
      (id) => doc.entityTypes.find((x) => x.id === id)?.attributes ?? [],
    );
    const shared = (attrs[0] ?? []).filter((a) => attrs[1]?.includes(a));
    const offered =
      value.key === null || shared.includes(value.key) ? shared : [value.key, ...shared];
    return (
      <Select<string>
        aria-label={label}
        data-handle={handle}
        value={value.key ?? NONE}
        onValueChange={(k) => onChange({ ...value, key: k === NONE ? null : k })}
        items={[
          { value: NONE, label: t("props.matchKeyNone") },
          ...offered.map((a) => ({ value: a, label: a })),
        ]}
      />
    );
  },
  display: (value) => value.key ?? t("props.matchKeyNone"),
});

/** A bill of materials: one row per entity type with a quantity. */
export const billOfMaterials = (): Control<readonly BomLine[]> => ({
  render: ({ value, onChange, handle, doc }) => {
    const unused = doc.entityTypes.filter((x) => !value.some((p) => p.entityType === x.id));
    return (
      <div className="flex flex-col gap-1" data-handle={handle}>
        {value.map((p, i) => {
          const known = doc.entityTypes.some((x) => x.id === p.entityType);
          const name = known ? typeName(doc, p.entityType) : t("props.missingType");
          return (
            <div key={p.entityType} data-reveal-scope className="flex items-center gap-1">
              <span className="flex h-7 min-w-0 flex-1 items-center text-13">
                <span className={known ? "truncate" : "truncate text-danger"}>{name}</span>
              </span>
              <NumberInput
                aria-label={t("props.bomQty", { name })}
                className="w-16"
                value={p.quantity}
                min={1}
                integer
                onChange={(quantity) =>
                  onChange(value.map((x, j) => (j === i ? { ...x, quantity } : x)))
                }
              />
              <Tooltip content={t("props.bomRemove", { name })}>
                <IconButton
                  size="sm"
                  data-reveal
                  label={t("props.bomRemove", { name })}
                  icon={<Icon name="trash" />}
                  onClick={() => onChange(value.filter((_, j) => j !== i))}
                />
              </Tooltip>
            </div>
          );
        })}
        <Select<string>
          aria-label={t("props.bomAdd")}
          value=""
          placeholder={t("props.bomAdd")}
          disabled={unused.length === 0}
          onValueChange={(id) => onChange([...value, { entityType: id, quantity: 1 }])}
          items={unused.map((x) => ({ value: x.id, label: x.name }))}
          leading={<Icon name="plus" className="text-faint" />}
          data-handle={`${handle}:add`}
        />
      </div>
    );
  },
  display: (value, doc) =>
    value.length === 0
      ? t("props.bomNone")
      : value.map((p) => `${typeName(doc, p.entityType)} ${p.quantity}`).join(", "),
});

/** Resource pools by name, added from a list and removed one by one (a Release's pools). */
export const poolList = (empty: () => string): Control<readonly ObjectId[]> => ({
  render: ({ value, onChange, handle, doc }) => {
    const pools = doc.order
      .map((id) => doc.blocks[id])
      .filter((b): b is BlockOfKind<"resourcePool"> => b?.kind === "resourcePool");
    const unused = pools.filter((p) => !value.includes(p.id));
    return (
      <div className="flex flex-col gap-1" data-handle={handle}>
        {value.map((id) => {
          const name = doc.blocks[id]?.name ?? t("props.missingPool");
          return (
            <div key={id} data-reveal-scope className="flex items-center gap-1">
              <span className="flex h-7 min-w-0 flex-1 items-center gap-2 text-13">
                <BlockIcon kind="resourcePool" className="text-faint" />
                <span className="truncate">{name}</span>
              </span>
              <Tooltip content={t("props.removeResource", { name })}>
                <IconButton
                  size="sm"
                  data-reveal
                  label={t("props.removeResource", { name })}
                  icon={<Icon name="trash" />}
                  onClick={() => onChange(value.filter((x) => x !== id))}
                />
              </Tooltip>
            </div>
          );
        })}
        <Select<string>
          aria-label={t("props.addResource")}
          value=""
          placeholder={t("props.addResource")}
          disabled={unused.length === 0}
          onValueChange={(id) => {
            const pool = unused.find((p) => p.id === id);
            if (pool) onChange([...value, pool.id]);
          }}
          items={unused.map((p) => ({ value: p.id, label: p.name }))}
          leading={<Icon name="plus" className="text-faint" />}
          data-handle={`${handle}:add`}
        />
      </div>
    );
  },
  display: (value, doc) =>
    value.length === 0 ? empty() : value.map((id) => doc.blocks[id]?.name ?? id).join(", "),
});
