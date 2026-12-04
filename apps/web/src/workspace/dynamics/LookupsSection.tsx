import { Button, Icon, NumberInput, Section } from "@torvel/ui";
import { Fragment } from "react";
import type { SdModel } from "../../data/dynamics.ts";
import { t } from "../../locales/t.ts";
import { TextField, useApply } from "./fields.tsx";
import { freeName } from "./ops.ts";

type Lookup = SdModel["lookups"][number];
type Points = Lookup["points"];

/**
 * Lookup tables, called from equations like functions: `effect(x)`. Each row is one (x, y)
 * point; x must rise from row to row, and the server says so when it does not.
 */
export function LookupsSection({ sd }: { sd: SdModel }) {
  const apply = useApply();
  const put = (lookup: Lookup) => apply([{ op: "sd", edit: { op: "put_lookup", lookup } }]);
  const add = () =>
    put({
      name: freeName(
        "effect",
        sd.lookups.map((l) => l.name),
      ),
      points: [
        [0, 0],
        [1, 1],
      ],
      extrapolate: false,
    });
  return (
    <Section title={t("dynamics.lookups")} data-handle="dynamics:lookups">
      {sd.lookups.length === 0 && (
        <p className="text-12 text-muted-foreground">{t("dynamics.lookupsEmpty")}</p>
      )}
      {sd.lookups.map((lookup) => (
        <LookupTable
          key={lookup.name}
          lookup={lookup}
          onChange={(points) => void put({ ...lookup, points })}
          onRename={(name) =>
            void apply([
              { op: "sd", edit: { op: "remove_lookup", name: lookup.name } },
              { op: "sd", edit: { op: "put_lookup", lookup: { ...lookup, name } } },
            ])
          }
          onRemove={() =>
            void apply([{ op: "sd", edit: { op: "remove_lookup", name: lookup.name } }])
          }
        />
      ))}
      <Button
        variant="ghost"
        size="sm"
        data-handle="dynamics:add-lookup"
        onClick={() => void add()}
      >
        <Icon name="plus" size={12} />
        {t("dynamics.addLookup")}
      </Button>
    </Section>
  );
}

function LookupTable({
  lookup,
  onChange,
  onRename,
  onRemove,
}: {
  lookup: Lookup;
  onChange: (points: Points) => void;
  onRename: (name: string) => void;
  onRemove: () => void;
}) {
  const set = (row: number, col: 0 | 1, value: number) =>
    onChange(
      lookup.points.map((p, i) =>
        i === row ? (col === 0 ? [value, p[1] ?? 0] : [p[0] ?? 0, value]) : p,
      ),
    );
  const last = lookup.points[lookup.points.length - 1] ?? [0, 0];
  return (
    <div className="flex flex-col gap-2 rounded-control p-2 edge-strong">
      <TextField label={t("dynamics.field.name")} value={lookup.name} mono onCommit={onRename} />
      <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-1.5">
        <span className="text-11 text-muted-foreground">{t("dynamics.lookupX")}</span>
        <span className="text-11 text-muted-foreground">{t("dynamics.lookupY")}</span>
        <span />
        {lookup.points.map((p, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a point is its row; rows only append or drop
          <Fragment key={i}>
            <NumberInput
              aria-label={t("dynamics.lookupXAt", { row: i + 1 })}
              value={p[0] ?? 0}
              onChange={(x) => set(i, 0, x)}
            />
            <NumberInput
              aria-label={t("dynamics.lookupYAt", { row: i + 1 })}
              value={p[1] ?? 0}
              onChange={(y) => set(i, 1, y)}
            />
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("dynamics.removePoint", { row: i + 1 })}
              disabled={lookup.points.length <= 2}
              onClick={() => onChange(lookup.points.filter((_, j) => j !== i))}
            >
              <Icon name="minus" size={12} />
            </Button>
          </Fragment>
        ))}
      </div>
      <div className="flex justify-between">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange([...lookup.points, [(last[0] ?? 0) + 1, last[1] ?? 0]])}
        >
          <Icon name="plus" size={12} />
          {t("dynamics.addPoint")}
        </Button>
        <Button variant="ghost" size="sm" onClick={onRemove}>
          <Icon name="trash" size={12} />
          {t("dynamics.removeLookup")}
        </Button>
      </div>
    </div>
  );
}
