import { useMemo } from "react";
import { fmt } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useUi } from "../../state/ui-store.ts";
import {
  type DistributionData,
  histogramOption,
  type SeriesData,
  seriesOption,
} from "./analysis-charts.ts";
import { EChart } from "./EChart.tsx";

/** Time plot of a run's time-weighted series (results.series) with its band and warm-up mark. */
export function SeriesPanel({ data }: { data: SeriesData }) {
  const theme = useUi((s) => s.theme);
  const option = useMemo(() => seriesOption(theme, data), [theme, data]);
  return (
    <section className="flex flex-col gap-2 surface-card p-4">
      <h3 className="text-13 font-medium">{data.label}</h3>
      <EChart label={data.label} height={220} option={option} />
      <p className="text-12 text-faint">
        {data.warmup === null
          ? t("analysis.noWarmup")
          : data.warmup.reliable
            ? t("analysis.warmupNote", { hours: fmt(data.warmup.suggestedSeconds / 3600, 1) })
            : t("analysis.warmupUnreliable")}
      </p>
    </section>
  );
}

/** Histogram of per-entity times (results.distribution) with its percentiles marked. */
export function DistributionPanel({ data }: { data: DistributionData }) {
  const theme = useUi((s) => s.theme);
  const option = useMemo(() => histogramOption(theme, data), [theme, data]);
  return (
    <section className="flex flex-col gap-2 surface-card p-4">
      <h3 className="text-13 font-medium">{data.label}</h3>
      <EChart label={data.label} height={220} option={option} />
      <p className="text-12 text-faint">{t("analysis.percentileNote")}</p>
    </section>
  );
}
