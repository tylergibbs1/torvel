import { ProductName } from "@torvel/contracts";
import { NumberInput, UnitSelect } from "@torvel/ui";
import { checkText, docScope, scopeVocabulary, type TextRead } from "../../data/expression.ts";
import { trimmed } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import type { Control, NumberRange } from "./controls.tsx";
import { ExpressionInput } from "./ExpressionInput.tsx";

/** An amount or a rate: a number with its unit, the unit picked beside it. */
export interface Quantity<U extends string> {
  readonly value: number;
  readonly unit: U;
}

export const quantity = <U extends string>(
  units: readonly U[],
  range: NumberRange,
): Control<Quantity<U>> & { range: NumberRange } => ({
  range,
  render: ({ value, onChange, label, handle }) => (
    <NumberInput
      aria-label={label}
      data-handle={handle}
      value={value.value}
      {...(range.min !== null ? { min: range.min } : {})}
      {...(range.max !== null ? { max: range.max } : {})}
      onChange={(v) => onChange({ ...value, value: v })}
      unitSelect={
        <UnitSelect
          aria-label={t("field.unit", { label })}
          value={value.unit}
          units={units}
          onValueChange={(unit) => onChange({ ...value, unit })}
        />
      }
    />
  ),
  display: (value) => `${trimmed(value.value)} ${value.unit}`,
});

function readProduct(text: string): TextRead {
  const valid = ProductName.safeParse(text).success;
  return valid ? { ok: true } : { ok: false, message: t("form.fluid.productInvalid"), offset: 0 };
}

/** A product's name ("water", "grade A"); empty is none, where a block allows none. */
export const productName = (placeholder: () => string): Control<string> => ({
  render: ({ value, onChange, label, handle }) => (
    <ExpressionInput
      label={label}
      value={value}
      read={readProduct}
      vocabulary={{ words: [] }}
      placeholder={placeholder()}
      handle={handle}
      onCommit={onChange}
    />
  ),
  display: (value) => (value === "" ? placeholder() : value),
});

/** A valve's opening as an expression over the model's tables, from 0 (shut) to 1 (open). */
export const openingExpression = (): Control<string> => ({
  render: ({ value, onChange, label, handle, doc }) => {
    const scope = docScope(doc);
    return (
      <ExpressionInput
        label={label}
        value={value}
        read={(text) => checkText(text, scope, ["number"])}
        vocabulary={scopeVocabulary(scope)}
        placeholder={t("form.valve.expressionPlaceholder")}
        handle={handle}
        onCommit={onChange}
      />
    );
  },
  display: (value) => value,
});
