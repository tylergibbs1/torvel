import type { ComparisonFamily } from "@torvel/contracts";
import { t } from "../../locales/t.ts";

/** A confidence level as the results print it: 0.95 → "95%", 0.98333 → "98.3%". */
export const levelText = (level: number): string => `${Number((level * 100).toPrecision(3))}%`;

/** "Holm-adjusted, 3 comparisons": the family a comparison verdict was judged in. */
export const familyText = (family: ComparisonFamily): string =>
  t("results.family", { count: family.size });
