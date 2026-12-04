import {
  Button,
  Field,
  Icon,
  IconButton,
  Input,
  NumberInput,
  SegmentedControl,
  Select,
  Tooltip,
} from "@torvel/ui";
import { useState } from "react";
import { formatTiming } from "../../data/distribution.ts";
import { docScope } from "../../data/expression.ts";
import type { ConveyorStation, Divert, Merge, ModelDocument, ObjectId } from "../../data/types.ts";
import { trimmed } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import type { Control } from "./controls.tsx";
import { TimingField } from "./fields.tsx";

/**
 * Property editors for the conveyor family: a belt's stations, and the merge and divert rules
 * of a conveyor or transfer. Each edits one value; the form turns it into one command.
 */

const nameOf = (doc: ModelDocument, id: ObjectId) => doc.blocks[id]?.name ?? id;

/** A station list and whether the belt accumulates (only then can a station halt the belt). */
export interface StationsValue {
  readonly stations: readonly ConveyorStation[];
  readonly accumulating: boolean;
}

/** Metres between a new station and the one before it. */
const STATION_SPACING = 1;

export const stationList = (): Control<StationsValue> => ({
  render: ({ value, onChange, handle, doc }) => {
    const set = (stations: readonly ConveyorStation[]) => onChange({ ...value, stations });
    const patch = (i: number, p: Partial<ConveyorStation>) =>
      set(value.stations.map((s, j) => (j === i ? { ...s, ...p } : s)));
    const last = value.stations[value.stations.length - 1];
    return (
      <div className="flex flex-col gap-2" data-handle={handle}>
        {value.stations.map((s, i) => {
          const name = s.name ?? t("props.stationName", { n: i + 1 });
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: stations are positional; names repeat
            <div key={i} data-reveal-scope className="flex flex-col gap-1">
              <div className="flex items-center gap-1">
                <span className="flex h-7 min-w-0 flex-1 items-center text-13">
                  <span className="truncate">{name}</span>
                </span>
                <NumberInput
                  aria-label={t("props.stationPosition", { name })}
                  data-handle={`${handle}:${i}:position`}
                  className="w-20"
                  value={s.position}
                  min={0}
                  step={0.5}
                  unit={t("unit.m")}
                  onChange={(position) => patch(i, { position })}
                />
                <Tooltip content={t("props.stationRemove", { name })}>
                  <IconButton
                    size="sm"
                    data-reveal
                    label={t("props.stationRemove", { name })}
                    icon={<Icon name="trash" />}
                    onClick={() => set(value.stations.filter((_, j) => j !== i))}
                  />
                </Tooltip>
              </div>
              {/* Its own row, so the mean it reports shows under it, not under the whole list. */}
              <Field label={t("props.stationTime", { name })} labelHidden>
                <TimingField
                  label={t("props.stationTime", { name })}
                  value={s.time}
                  onChange={(time) => patch(i, { time })}
                  scope={docScope(doc)}
                />
              </Field>
              {value.accumulating && (
                <SegmentedControl<ConveyorStation["stop"]>
                  aria-label={t("props.stationStop", { name })}
                  data-handle={`${handle}:${i}:stop`}
                  fill
                  value={s.stop}
                  onValueChange={(stop) => patch(i, { stop })}
                  options={[
                    { value: "item", label: t("props.stationStopItem") },
                    { value: "belt", label: t("props.stationStopBelt") },
                  ]}
                />
              )}
            </div>
          );
        })}
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          data-handle={`${handle}:add`}
          onClick={() =>
            set([
              ...value.stations,
              {
                position: last ? last.position + STATION_SPACING : STATION_SPACING,
                time: { kind: "constant", value: 5, unit: "s" },
                stop: "item",
              },
            ])
          }
        >
          <Icon name="plus" />
          {t("props.stationAdd")}
        </Button>
      </div>
    );
  },
  display: (value) =>
    value.stations.length === 0
      ? t("props.stationsNone")
      : value.stations.map((s) => `${trimmed(s.position)} m: ${formatTiming(s.time)}`).join(", "),
});

/** A merge rule and the inputs it orders. */
export interface MergeValue {
  readonly merge: Merge;
  readonly inputs: readonly ObjectId[];
}

/** Inputs in priority order: the rule's order first, then inputs it does not name yet. */
const ordered = (v: MergeValue): ObjectId[] => {
  const named =
    v.merge.kind === "priority" ? v.merge.order.filter((id) => v.inputs.includes(id)) : [];
  return [...named, ...v.inputs.filter((id) => !named.includes(id))];
};

export const mergeRule = (): Control<MergeValue> => ({
  render: ({ value, onChange, label, handle, doc }) => {
    const order = ordered(value);
    const move = (i: number, by: -1 | 1) => {
      const next = [...order];
      const [id] = next.splice(i, 1);
      if (id === undefined) return;
      next.splice(i + by, 0, id);
      onChange({ ...value, merge: { kind: "priority", order: next } });
    };
    return (
      <div className="flex flex-col gap-1" data-handle={handle}>
        <SegmentedControl<Merge["kind"]>
          aria-label={label}
          disabled={value.inputs.length < 2}
          fill
          value={value.merge.kind}
          onValueChange={(kind) =>
            onChange({
              ...value,
              merge: kind === "firstCome" ? { kind } : { kind, order },
            })
          }
          options={[
            { value: "firstCome", label: t("props.mergeFirstCome") },
            { value: "priority", label: t("props.mergePriority") },
          ]}
        />
        {value.merge.kind === "priority" &&
          order.map((id, i) => (
            <div key={id} data-reveal-scope className="flex items-center gap-1">
              <span className="w-5 text-right text-13 text-faint tnum">{i + 1}</span>
              <span className="flex h-7 min-w-0 flex-1 items-center text-13">
                <span className="truncate">{nameOf(doc, id)}</span>
              </span>
              <IconButton
                size="sm"
                data-reveal
                disabled={i === 0}
                label={t("props.mergeEarlier", { name: nameOf(doc, id) })}
                icon={<Icon name="chevron-up" />}
                onClick={() => move(i, -1)}
              />
              <IconButton
                size="sm"
                data-reveal
                disabled={i === order.length - 1}
                label={t("props.mergeLater", { name: nameOf(doc, id) })}
                icon={<Icon name="chevron-down" />}
                onClick={() => move(i, 1)}
              />
            </div>
          ))}
      </div>
    );
  },
  display: (value, doc) =>
    value.merge.kind === "firstCome"
      ? t("props.mergeFirstCome")
      : ordered(value)
          .map((id) => nameOf(doc, id))
          .join(" > "),
});

/** A divert rule and the outputs it chooses from. */
export interface DivertValue {
  readonly divert: Divert | null;
  readonly outputs: readonly ObjectId[];
}

/** A fresh rule of `kind` over `outputs` (at least two). */
function freshDivert(
  kind: Divert["kind"],
  outputs: readonly ObjectId[],
  doc: ModelDocument,
): Divert {
  const first = outputs[0] as ObjectId;
  const lastOut = outputs[outputs.length - 1] as ObjectId;
  switch (kind) {
    case "roundRobin":
      return { kind, to: outputs };
    case "condition":
      return { kind, cases: [{ when: "true", to: first }], default: lastOut };
    case "destination":
      return {
        kind,
        attribute: doc.entityTypes.flatMap((e) => e.attributes)[0] ?? "destination",
        to: outputs,
        default: lastOut,
      };
  }
}

const DIVERTS: readonly Divert["kind"][] = ["roundRobin", "condition", "destination"];

/** A condition typed in, committed on blur or Enter. */
function WhenCell({
  label,
  value,
  handle,
  onCommit,
}: {
  label: string;
  value: string;
  handle: string;
  onCommit: (when: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? value;
  const finish = () => {
    if (draft !== null && draft.trim() !== "" && draft !== value) onCommit(draft.trim());
    setDraft(null);
  };
  return (
    <Input
      aria-label={label}
      aria-invalid={text.trim() === ""}
      data-handle={handle}
      frameClassName="h-7 min-w-0 flex-1"
      className="px-1.5 font-mono text-12"
      value={text}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}

export const divertRule = (): Control<DivertValue> => ({
  render: ({ value, onChange, label, handle, doc }) => {
    const { divert, outputs } = value;
    const set = (d: Divert) => onChange({ ...value, divert: d });
    const outs = outputs.map((id) => ({ value: id as string, label: nameOf(doc, id) }));
    return (
      <div className="flex flex-col gap-1" data-handle={handle}>
        <Select<Divert["kind"] | "">
          aria-label={label}
          disabled={outputs.length < 2}
          value={divert?.kind ?? ""}
          placeholder={t("props.divertChoose")}
          onValueChange={(kind) => {
            if (kind !== "") set(freshDivert(kind, outputs, doc));
          }}
          items={DIVERTS.map((k) => ({ value: k, label: t(`props.divert.${k}`) }))}
        />
        {divert?.kind === "roundRobin" && (
          <span className="text-13 text-muted-foreground">
            {t("props.divertTurns", { names: divert.to.map((id) => nameOf(doc, id)).join(", ") })}
          </span>
        )}
        {divert?.kind === "condition" && (
          <>
            {divert.cases.map((c, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: cases are tried in order
              <div key={i} data-reveal-scope className="flex flex-col gap-1">
                <div className="flex items-center gap-1">
                  <WhenCell
                    label={t("props.divertWhen", { n: i + 1 })}
                    value={c.when}
                    handle={`${handle}:${i}:when`}
                    onCommit={(when) =>
                      set({
                        ...divert,
                        cases: divert.cases.map((x, j) => (j === i ? { ...x, when } : x)),
                      })
                    }
                  />
                  <Tooltip content={t("props.divertRemove", { n: i + 1 })}>
                    <IconButton
                      size="sm"
                      data-reveal
                      disabled={divert.cases.length === 1}
                      label={t("props.divertRemove", { n: i + 1 })}
                      icon={<Icon name="trash" />}
                      onClick={() =>
                        set({ ...divert, cases: divert.cases.filter((_, j) => j !== i) })
                      }
                    />
                  </Tooltip>
                </div>
                <Select<string>
                  aria-label={t("props.divertTo", { n: i + 1 })}
                  value={c.to}
                  leading={<span className="text-faint">{t("props.divertGoesTo")}</span>}
                  onValueChange={(to) =>
                    set({
                      ...divert,
                      cases: divert.cases.map((x, j) =>
                        j === i ? { ...x, to: to as ObjectId } : x,
                      ),
                    })
                  }
                  items={outs}
                />
              </div>
            ))}
            <Button
              variant="ghost"
              size="sm"
              className="self-start"
              data-handle={`${handle}:add`}
              onClick={() =>
                set({
                  ...divert,
                  cases: [...divert.cases, { when: "true", to: outputs[0] as ObjectId }],
                })
              }
            >
              <Icon name="plus" />
              {t("props.divertAddCase")}
            </Button>
          </>
        )}
        {divert?.kind === "destination" && (
          <Select<string>
            aria-label={t("props.divertAttribute")}
            value={divert.attribute}
            onValueChange={(attribute) => set({ ...divert, attribute })}
            items={[
              ...new Set([divert.attribute, ...doc.entityTypes.flatMap((e) => e.attributes)]),
            ].map((a) => ({ value: a, label: a }))}
          />
        )}
        {divert !== null && divert.kind !== "roundRobin" && (
          <Select<string>
            aria-label={t("props.divertDefault")}
            value={divert.default}
            leading={<span className="text-faint">{t("props.divertDefault")}</span>}
            onValueChange={(d) => set({ ...divert, default: d as ObjectId })}
            items={outs}
          />
        )}
      </div>
    );
  },
  display: (value, doc) => {
    const d = value.divert;
    if (d === null) return t("props.divertNone");
    if (d.kind === "roundRobin")
      return t("props.divertTurns", { names: d.to.map((id) => nameOf(doc, id)).join(", ") });
    return `${t(`props.divert.${d.kind}`)}, ${t("props.divertDefault")}: ${nameOf(doc, d.default)}`;
  },
});
