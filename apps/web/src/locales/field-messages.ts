import type { FieldMessages, NumberRule } from "@torvel/ui";
import { t } from "./t.ts";

/** Why a number draft is not accepted, from the field's own limits: "Whole number, 1 or more". */
export function numberRule({ integer, min, max }: NumberRule): string {
  const kind = integer ? t("field.rule.whole") : t("field.rule.number");
  if (min !== null && max !== null) return t("field.rule.range", { kind, min, max });
  if (min !== null) return t("field.rule.min", { kind, min });
  if (max !== null) return t("field.rule.max", { kind, max });
  return t("field.rule.any", { kind });
}

export const FIELD_MESSAGES: FieldMessages = {
  enterToApply: t("field.enterToApply"),
  numberRule,
  proposed: (value) => t("field.proposed", { value }),
};
