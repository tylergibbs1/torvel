import {
  type ENTITY_TYPE_METRICS,
  type MetricRef,
  type Model,
  metricInfo,
  STATISTIC_METRICS,
  type StatisticMetric,
  type SYSTEM_METRICS,
  statisticHas,
} from "@torvel/contracts";
import { t } from "../../../locales/t.ts";

/** How a dashboard names and measures a metric: in the model's own names, with a short unit. */

const SYSTEM: Record<(typeof SYSTEM_METRICS)[number], () => string> = {
  arrivals: () => t("dashboards.metric.arrivals"),
  completions: () => t("dashboards.metric.completions"),
  scrapped: () => t("dashboards.metric.scrapped"),
  dropped: () => t("dashboards.metric.dropped"),
  throughputPerHour: () => t("dashboards.metric.throughputPerHour"),
  wipMean: () => t("dashboards.metric.wipMean"),
  wipMax: () => t("dashboards.metric.wipMax"),
  queueWaitMean: () => t("dashboards.metric.queueWaitMean"),
};

const ENTITY: Record<(typeof ENTITY_TYPE_METRICS)[number], () => string> = {
  completed: () => t("dashboards.metric.completed"),
  cycleTimeMean: () => t("dashboards.metric.cycleTimeMean"),
  unfinished: () => t("dashboards.metric.unfinished"),
};

const STATISTIC: Record<StatisticMetric, () => string> = {
  count: () => t("dashboards.metric.count"),
  sum: () => t("dashboards.metric.sum"),
  mean: () => t("dashboards.metric.mean"),
  min: () => t("dashboards.metric.min"),
  max: () => t("dashboards.metric.max"),
  final: () => t("dashboards.metric.final"),
};

export function metricLabel(ref: MetricRef, model: Model): string {
  switch (ref.scope) {
    case "system":
      return SYSTEM[ref.metric]();
    case "object": {
      const name = model.objects.find((o) => o.id === ref.objectId)?.name ?? ref.objectId;
      return t("dashboards.metric.of", { name, metric: ref.metric });
    }
    case "entityType": {
      const name =
        model.entityTypes.find((e) => e.id === ref.entityTypeId)?.name ?? ref.entityTypeId;
      return t("dashboards.metric.of", { name, metric: ENTITY[ref.metric]() });
    }
    case "statistic": {
      const name = model.statistics?.find((s) => s.id === ref.statisticId)?.name ?? ref.statisticId;
      return t("dashboards.metric.of", { name, metric: STATISTIC[ref.metric]() });
    }
  }
}

/** "/h", "s" or nothing; a statistic of durations is in seconds except its count. */
export function metricUnit(
  ref: MetricRef,
  statisticUnits: Readonly<Record<string, string>>,
): string {
  if (ref.scope === "statistic")
    return statisticUnits[ref.statisticId] === "s" && ref.metric !== "count" ? "s" : "";
  switch (metricInfo(ref).quantity) {
    case "rate":
      return "/h";
    case "duration":
      return "s";
    default:
      return "";
  }
}

/** The metrics a chart offers: the system's, each entity type's cycle time and each statistic's. */
export function metricChoices(model: Model): MetricRef[] {
  return [
    { scope: "system", metric: "throughputPerHour" },
    { scope: "system", metric: "completions" },
    { scope: "system", metric: "wipMean" },
    { scope: "system", metric: "wipMax" },
    { scope: "system", metric: "queueWaitMean" },
    ...model.entityTypes.map(
      (e): MetricRef => ({ scope: "entityType", entityTypeId: e.id, metric: "cycleTimeMean" }),
    ),
    ...(model.statistics ?? []).flatMap((s) =>
      STATISTIC_METRICS.filter((m) => statisticHas(s.kind, m)).map(
        (metric): MetricRef => ({ scope: "statistic", statisticId: s.id, metric }),
      ),
    ),
  ];
}
