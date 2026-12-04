import type { AttributeAssignment } from "@torvel/contracts";
import { Icon, IconButton, Select, Tooltip } from "@torvel/ui";
import {
  assignedValue,
  checkText,
  docScope,
  scopeVocabulary,
  valueText,
} from "../../data/expression.ts";
import type { BlockOfKind, ModelDocument, ObjectId } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { BlockIcon } from "../BlockIcon.tsx";
import type { Control } from "./controls.tsx";
import { ExpressionInput } from "./ExpressionInput.tsx";

/** Every attribute name any entity type defines, sorted. */
const attributeNames = (doc: ModelDocument) =>
  [...new Set(doc.entityTypes.flatMap((x) => x.attributes))].sort();

/** Whether some entity type defines `name` as a number. */
const isNumeric = (doc: ModelDocument, name: string) =>
  doc.entityTypes.some((x) => x.numbers.includes(name));

const shown = (a: AttributeAssignment) =>
  a.value.kind === "choice"
    ? t("props.assignOneOf", { values: a.value.options.map((o) => String(o.value)).join(", ") })
    : valueText(a.value);

/**
 * Attributes an Assign sets: one row each, a value or an expression computed per entity
 * (`weight * 1.2`, `lookup("rates", "size", size, "minutes")`), typed against the attribute.
 * A random choice made through the CLI or MCP shows its options and can only be removed here.
 */
export const assignments = (): Control<readonly AttributeAssignment[]> => ({
  render: ({ value, onChange, handle, doc }) => {
    const unused = attributeNames(doc).filter((n) => !value.some((a) => a.attribute === n));
    const scope = docScope(doc);
    const vocabulary = scopeVocabulary(scope);
    return (
      <div className="flex flex-col gap-1" data-handle={handle}>
        {value.map((a, i) => (
          <div key={a.attribute} data-reveal-scope className="flex items-center gap-1">
            <span className="flex h-7 w-20 shrink-0 items-center text-13">
              <span className="truncate">{a.attribute}</span>
            </span>
            {a.value.kind === "choice" ? (
              <span className="flex h-7 min-w-0 flex-1 items-center truncate text-13 text-muted-foreground">
                {shown(a)}
              </span>
            ) : (
              <ExpressionInput
                className="flex-1"
                label={t("props.assignValue", { name: a.attribute })}
                value={valueText(a.value)}
                read={(text) =>
                  checkText(text, scope, [isNumeric(doc, a.attribute) ? "number" : "string"])
                }
                vocabulary={vocabulary}
                messages="shared"
                handle={`${handle}:${a.attribute}`}
                onCommit={(text) =>
                  onChange(
                    value.map((x, j) =>
                      j === i ? { attribute: x.attribute, value: assignedValue(text) } : x,
                    ),
                  )
                }
              />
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

/**
 * The true branch's test, a condition expression over the entity's attributes and the model's
 * tables (`size >= 3 and colour = "red"`); empty until one is typed.
 */
export const routeCondition = (): Control<string> => ({
  render: ({ value, onChange, label, handle, doc }) => {
    const scope = docScope(doc);
    return (
      <ExpressionInput
        label={label}
        value={value}
        read={(text) => checkText(text, scope, ["bool"])}
        vocabulary={scopeVocabulary(scope)}
        placeholder={t("props.conditionPlaceholder")}
        handle={handle}
        onCommit={onChange}
      />
    );
  },
  display: (value) => (value === "" ? t("props.conditionUnset") : value),
});

/** A number attribute, picked from those the entity types define (a missing one stays listed). */
export const numberAttribute = (): Control<string> => ({
  render: ({ value, onChange, label, handle, doc }) => {
    const names = attributeNames(doc).filter((n) => isNumeric(doc, n));
    const offered = names.includes(value) ? names : [value, ...names];
    return (
      <div data-handle={handle}>
        <Select<string>
          aria-label={label}
          value={value}
          onValueChange={onChange}
          items={offered.map((n) => ({ value: n, label: n }))}
        />
      </div>
    );
  },
  display: (value) => value,
});

/**
 * Expression text (docs/expressions.md), committed on blur or Enter. The model checks it on
 * every edit, so a mistake shows as the block's validation issue with the reason.
 */
export const expressionText = (): Control<string> => ({
  render: ({ value, onChange, label, handle }) => (
    <ExpressionInput label={label} value={value} onCommit={onChange} handle={handle} />
  ),
  display: (value) => value,
});

function ExpressionInput({
  label,
  value,
  onCommit,
  handle,
}: {
  label: string;
  value: string;
  onCommit: (v: string) => void;
  handle: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? value;
  const empty = text.trim() === "";
  const finish = () => {
    if (draft !== null && !empty && draft.trim() !== value) onCommit(draft.trim());
    setDraft(null);
  };
  return (
    <Input
      mono
      aria-label={label}
      aria-invalid={empty}
      data-handle={handle}
      spellCheck={false}
      autoComplete="off"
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
