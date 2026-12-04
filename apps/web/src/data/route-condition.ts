import { t } from "../locales/t.ts";
import type { ConditionOp, RouteCondition } from "./types.ts";

export const OP_LABEL: Readonly<Record<ConditionOp, () => string>> = {
  "=": () => t("op.eq"),
  "!=": () => t("op.ne"),
  "<": () => t("op.lt"),
  "<=": () => t("op.le"),
  ">": () => t("op.gt"),
  ">=": () => t("op.ge"),
};

/** "size ≥ 3", or a prompt while no attribute is chosen. */
export const conditionText = (c: RouteCondition) =>
  c.attribute === null
    ? t("props.conditionUnset")
    : `${c.attribute} ${OP_LABEL[c.op]()} ${String(c.value)}`;
