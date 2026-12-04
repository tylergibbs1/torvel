import type { AttributeAssignment, AttributeValue } from "@torvel/contracts";
import { Icon, IconButton, Input, Select, Tooltip } from "@torvel/ui";
import { useState } from "react";
import { conditionText, OP_LABEL } from "../../data/route-condition.ts";
import type {
  BlockOfKind,
  ConditionOp,
  ModelDocument,
  ObjectId,
  RouteCondition,
} from "../../data/types.ts";
import { CONDITION_OPS } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { BlockIcon } from "../BlockIcon.tsx";
import type { Control } from "./controls.tsx";

/** Every attribute name any entity type defines, sorted. */
const attributeNames = (doc: ModelDocument) =>
  [...new Set(doc.entityTypes.flatMap((x) => x.attributes))].sort();

/** Whether some entity type defines `name` as a number. */
const isNumeric = (doc: ModelDocument, name: string) =>
  doc.entityTypes.some((x) => x.numbers.includes(name));

/**
 * One attribute value, typed in and committed on blur or Enter: a number for a number
 * attribute (anything else is marked invalid and not committed), text otherwise.
 */
function ValueCell({
  label,
  value,
  numeric,
  onCommit,
  handle,
}: {
  label: string;
  value: AttributeValue;
  numeric: boolean;
  onCommit: (v: AttributeValue) => void;
  handle: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? String(value);
  const parsed: AttributeValue | null = numeric
    ? text.trim() !== "" && Number.isFinite(Number(text))
      ? Number(text)
      : null
    : text;
  const finish = () => {
    if (draft !== null && parsed !== null && parsed !== value) onCommit(parsed);
    setDraft(null);
  };
  return (
    <Input
      aria-label={label}
      aria-invalid={parsed === null}
      data-handle={handle}
      inputMode={numeric ? "decimal" : "text"}
      frameClassName="h-7 w-20"
      className={numeric ? "px-1.5 text-right tnum" : "px-1.5"}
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

const shown = (a: AttributeAssignment) => {
  switch (a.value.kind) {
    case "fixed":
      return String(a.value.value);
    case "choice":
      return t("props.assignOneOf", {
        values: a.value.options.map((o) => String(o.value)).join(", "),
      });
    case "expression":
      return a.value.expr;
  }
};

/**
 * Attributes an Assign sets: one row each, a fixed value typed in. A random choice made
 * through the CLI or MCP shows its options and can only be removed here.
 */
export const assignments = (): Control<readonly AttributeAssignment[]> => ({
  render: ({ value, onChange, handle, doc }) => {
    const unused = attributeNames(doc).filter((n) => !value.some((a) => a.attribute === n));
    return (
      <div className="flex flex-col gap-1" data-handle={handle}>
        {value.map((a, i) => (
          <div key={a.attribute} data-reveal-scope className="flex items-center gap-1">
            <span className="flex h-7 min-w-0 flex-1 items-center text-13">
              <span className="truncate">{a.attribute}</span>
            </span>
            {a.value.kind === "fixed" ? (
              <ValueCell
                label={t("props.assignValue", { name: a.attribute })}
                value={a.value.value}
                numeric={isNumeric(doc, a.attribute)}
                handle={`${handle}:${a.attribute}`}
                onCommit={(v) =>
                  onChange(
                    value.map((x, j) =>
                      j === i ? { attribute: x.attribute, value: { kind: "fixed", value: v } } : x,
                    ),
                  )
                }
              />
            ) : (
              <span className="truncate text-13 text-muted-foreground">{shown(a)}</span>
            )}
            <Tooltip content={t("props.assignRemove", { name: a.attribute })}>
              <IconButton
                size="sm"
                data-reveal
                label={t("props.assignRemove", { name: a.attribute })}
                icon={<Icon name="trash" />}
                onClick={() => onChange(value.filter((_, j) => j !== i))}
              />
            </Tooltip>
          </div>
        ))}
        <Select<string>
          aria-label={t("props.assignAdd")}
          value=""
          placeholder={t("props.assignAdd")}
          disabled={unused.length === 0}
          onValueChange={(name) =>
            onChange([
              ...value,
              { attribute: name, value: { kind: "fixed", value: isNumeric(doc, name) ? 0 : "" } },
            ])
          }
          items={unused.map((n) => ({ value: n, label: n }))}
          leading={<Icon name="plus" className="text-faint" />}
          data-handle={`${handle}:add`}
        />
      </div>
    );
  },
  display: (value) =>
    value.length === 0
      ? t("props.assignNone")
      : value.map((a) => `${a.attribute} = ${shown(a)}`).join(", "),
});

/** The true branch's test: an attribute, a comparison and a value. */
export const routeCondition = (): Control<RouteCondition> => ({
  render: ({ value, onChange, label, handle, doc }) => {
    const names = attributeNames(doc);
    const offered =
      value.attribute === null || names.includes(value.attribute)
        ? names
        : [value.attribute, ...names];
    const numeric = value.attribute !== null && isNumeric(doc, value.attribute);
    const ops = numeric ? CONDITION_OPS : (["=", "!="] as const);
    return (
      <div className="flex items-center gap-1" data-handle={handle}>
        <Select<string>
          aria-label={label}
          value={value.attribute ?? ""}
          placeholder={t("props.conditionAttribute")}
          onValueChange={(attribute) =>
            onChange({
              attribute,
              op: isNumeric(doc, attribute) ? value.op : "=",
              value: isNumeric(doc, attribute) ? 0 : "",
            })
          }
          items={offered.map((n) => ({ value: n, label: n }))}
        />
        <Select<ConditionOp>
          aria-label={t("props.conditionOp")}
          value={value.op}
          onValueChange={(op) => onChange({ ...value, op })}
          items={ops.map((op) => ({ value: op, label: OP_LABEL[op]() }))}
        />
        <ValueCell
          label={t("props.conditionCompare")}
          value={value.value}
          numeric={numeric}
          handle={`${handle}:value`}
          onCommit={(v) => onChange({ ...value, value: v })}
        />
      </div>
    );
  },
  display: (value) => conditionText(value),
});

/** Measure starts by name, added from a list and removed one by one (a Measure end's starts). */
export const measureStarts = (): Control<readonly ObjectId[]> => ({
  render: ({ value, onChange, handle, doc }) => {
    const starts = doc.order
      .map((id) => doc.blocks[id])
      .filter((b): b is BlockOfKind<"measureStart"> => b?.kind === "measureStart");
    const unused = starts.filter((s) => !value.includes(s.id));
    return (
      <div className="flex flex-col gap-1" data-handle={handle}>
        {value.map((id) => {
          const name = doc.blocks[id]?.name ?? t("props.missingStart");
          return (
            <div key={id} data-reveal-scope className="flex items-center gap-1">
              <span className="flex h-7 min-w-0 flex-1 items-center gap-2 text-13">
                <BlockIcon kind="measureStart" className="text-faint" />
                <span className="truncate">{name}</span>
              </span>
              <Tooltip content={t("props.startRemove", { name })}>
                <IconButton
                  size="sm"
                  data-reveal
                  label={t("props.startRemove", { name })}
                  icon={<Icon name="trash" />}
                  onClick={() => onChange(value.filter((x) => x !== id))}
                />
              </Tooltip>
            </div>
          );
        })}
        <Select<string>
          aria-label={t("props.startAdd")}
          value=""
          placeholder={t("props.startAdd")}
          disabled={unused.length === 0}
          onValueChange={(id) => {
            const start = unused.find((s) => s.id === id);
            if (start) onChange([...value, start.id]);
          }}
          items={unused.map((s) => ({ value: s.id, label: s.name }))}
          leading={<Icon name="plus" className="text-faint" />}
          data-handle={`${handle}:add`}
        />
      </div>
    );
  },
  display: (value, doc) =>
    value.length === 0
      ? t("props.startsNone")
      : value.map((id) => doc.blocks[id]?.name ?? t("props.missingStart")).join(", "),
});
