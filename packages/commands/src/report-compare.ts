import {
  type Dashboard,
  type Estimate,
  type ExperimentResult,
  type MetricRef,
  type Model,
  metricKey,
  type Project,
} from "@torvel/contracts";
import { checkMetricRefs } from "@torvel/experiments";
import { labelOf } from "./report-charts.ts";
import { at, colourOf, esc, note, num, scale, svg } from "./report-svg.ts";

// An experiment's dashboards in its HTML report: each KPI and bar tile becomes one chart per
// metric comparing the arms, a dot at each arm's mean and a whisker for its 95% interval.
// Time plots, histograms, stacked and scatter tiles describe one run, so they are left out.

/** The metrics a dashboard's comparable tiles name, each once, in reading order. */
function comparedMetrics(d: Dashboard): MetricRef[] {
  const refs = d.items.flatMap((item) =>
    item.chart.kind === "kpi"
      ? [item.chart.metric]
      : item.chart.kind === "bar"
        ? item.chart.metrics
        : [],
  );
  const seen = new Set<string>();
  return refs.filter((ref) => {
    const key = metricKey(ref);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The metrics the project's dashboards show that its model reports, each once: experiments track
 * them so their reports can compare every arm on what the dashboards show.
 */
export function dashboardMetrics(project: Project): MetricRef[] {
  const seen = new Set<string>();
  return (project.dashboards ?? []).flatMap(comparedMetrics).filter((ref) => {
    const key = metricKey(ref);
    if (seen.has(key) || checkMetricRefs(project.model, [ref]).length > 0) return false;
    seen.add(key);
    return true;
  });
}

const ROW = 22;

/** One metric across arms: the baseline first, as the experiment lists them. */
function armChart(result: ExperimentResult, ref: MetricRef, model: Model): string {
  const key = metricKey(ref);
  const rows = result.arms.map((arm) => ({
    label: arm.role === "baseline" ? `${arm.label} (baseline)` : arm.label,
    e: (arm.summaries.find((s) => s.metric === key)?.estimate ?? {
      kind: "empty",
      n: 0,
    }) as Estimate,
  }));
  const shown = rows.flatMap(({ e }) =>
    e.kind === "interval"
      ? [e.mean - e.ci.halfWidth, e.mean + e.ci.halfWidth]
      : e.kind === "empty"
        ? []
        : [e.mean],
  );
  const name = labelOf(ref, model);
  if (shown.length === 0)
    return `<h4>${esc(name)}</h4>${note("No arm has a value for this metric.")}`;
  // As wide as a full-width tile, so the 11 px text is drawn at 11 px.
  const width = 1040;
  const left = 240;
  const f = { w: width, h: 16 + rows.length * ROW + 24, left, right: 70, top: 8, bottom: 24 };
  const x = scale(Math.min(...shown), Math.max(...shown), f.left, f.w - f.right);
  const body = rows
    .map(({ label, e }, i) => {
      const cy = f.top + i * ROW + ROW / 2;
      const text = `<text x="${f.left - 8}" y="${at(cy + 4)}" text-anchor="end">${esc(label)}</text>`;
      if (e.kind === "empty")
        return `${text}<text x="${f.left + 4}" y="${at(cy + 4)}">no data</text>`;
      const whisker =
        e.kind === "interval"
          ? `<line x1="${at(x.at(e.mean - e.ci.halfWidth))}" x2="${at(x.at(e.mean + e.ci.halfWidth))}" y1="${at(cy)}" y2="${at(cy)}" stroke="${colourOf(0)}" stroke-width="1.5"/>`
          : "";
      // The baseline is a ring, candidates are filled: told apart by shape, not colour alone.
      const dot =
        result.arms[i]?.role === "baseline"
          ? `<circle cx="${at(x.at(e.mean))}" cy="${at(cy)}" r="3.5" fill="#FFFFFF" stroke="${colourOf(0)}" stroke-width="1.5"/>`
          : `<circle cx="${at(x.at(e.mean))}" cy="${at(cy)}" r="3.5" fill="${colourOf(1)}"/>`;
      const end = e.kind === "interval" ? e.mean + e.ci.halfWidth : e.mean;
      const value = `<text x="${at(x.at(end) + 6)}" y="${at(cy + 4)}">${num(e.mean)}</text>`;
      return text + whisker + dot + value;
    })
    .join("");
  const ticks = x.ticks
    .map((v) => `<text x="${at(x.at(v))}" y="${f.h - 6}" text-anchor="middle">${num(v)}</text>`)
    .join("");
  return `<h4>${esc(name)}</h4>${svg(f, `${name} by arm`, body + ticks)}`;
}

/** The dashboards section of an experiment report; empty when no dashboard compares a metric. */
export function experimentDashboardsHtml(
  result: ExperimentResult,
  model: Model,
  dashboards: readonly Dashboard[],
): string {
  const sections = dashboards.flatMap((d) => {
    const refs = comparedMetrics(d);
    if (refs.length === 0) return [];
    const charts = refs.map(
      (ref) => `<figure class="tile w3">${armChart(result, ref, model)}</figure>`,
    );
    return [`<h3>${esc(d.name)}</h3><div class="dash">${charts.join("")}</div>`];
  });
  if (sections.length === 0) return "";
  return `<h2>Dashboards by arm</h2><p class="cap">Dot: the arm's mean; line: its 95% interval across replications. The baseline is a ring, candidates are filled dots.</p>${sections.join("")}`;
}
