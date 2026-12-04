import {
  type Dashboard,
  type DatasetSeries,
  type Estimate,
  type MetricRef,
  type Model,
  metricInfo,
  metricKey,
} from "@torvel/contracts";
import { estimate } from "@torvel/experiments";
import type { RunRecord } from "./results.ts";

// Charts of an HTML report as inline SVG: no script, no remote resource, the same drawing in
// every browser and in the golden (packages/commands/test/report-golden.test.ts). Colours are
// the light theme's chart tokens (docs/DESIGN.md, series-1…8 and text-faint), each series with
// its own dash so no line is told apart by colour alone.

const SERIES = ["#52525B", "#4D7C0F", "#A21CAF", "#0B0B0D", "#B080A8", "#47055B"] as const;
const DASH = ["", "6 3", "2 3", "8 3 2 3", "1 2", "10 4"] as const;
const AXIS = "#62626C";
const GRID = "#E9E9EC";

export const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

/** Four significant digits, no exponent below a million; the minus sign is U+2212. */
export function num(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const text = Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(4)));
  return text.replace("-", "−");
}

/** Coordinates in SVG to one decimal, so the markup is short and stable. */
const at = (n: number) => String(Math.round(n * 10) / 10);

function unitOf(ref: MetricRef, run: RunRecord): string {
  if (ref.scope === "statistic") {
    const unit = run.replications.find((r) => r.statistics?.[ref.statisticId])?.statistics?.[
      ref.statisticId
    ]?.unit;
    return unit === "s" && ref.metric !== "count" ? "s" : "";
  }
  switch (metricInfo(ref).quantity) {
    case "rate":
      return "/h";
    case "duration":
      return "s";
    default:
      return "";
  }
}

function labelOf(ref: MetricRef, model: Model): string {
  const label = metricInfo(ref).label;
  switch (ref.scope) {
    case "system":
      return label;
    case "object":
      return `${model.objects.find((o) => o.id === ref.objectId)?.name ?? ref.objectId}: ${label}`;
    case "entityType":
      return `${model.entityTypes.find((e) => e.id === ref.entityTypeId)?.name ?? ref.entityTypeId}: ${label}`;
    case "statistic":
      return `${model.statistics?.find((s) => s.id === ref.statisticId)?.name ?? ref.statisticId}: ${label}`;
  }
}

const estimateOf = (run: RunRecord, ref: MetricRef): Estimate =>
  run.summary.metrics[metricKey(ref)] ?? { kind: "empty", n: 0 };

/** "41.3 /h ± 0.82 (95% CI, n = 5)" as tile markup. */
function kpiTile(title: string, e: Estimate, unit: string): string {
  const u = unit === "" ? "" : ` <span class="u">${esc(unit)}</span>`;
  const value = e.kind === "empty" ? "no data" : `${num(e.mean)}${u}`;
  const spread =
    e.kind === "interval"
      ? `± ${num(e.ci.halfWidth)} (95% CI, n = ${e.n})`
      : e.kind === "insufficient"
        ? "one replication: no interval"
        : "";
  return `<div class="kpi"><div class="k">${esc(title)}</div><div class="v">${value}</div><div class="s">${spread}</div></div>`;
}

/** The headline KPIs of a run: throughput, work in process, queue wait, cycle time per type. */
export function headlineKpis(run: RunRecord, model: Model): string {
  const refs: MetricRef[] = [
    { scope: "system", metric: "throughputPerHour" },
    { scope: "system", metric: "wipMean" },
    { scope: "system", metric: "queueWaitMean" },
    ...model.entityTypes.map((t) => ({
      scope: "entityType" as const,
      entityTypeId: t.id,
      metric: "cycleTimeMean" as const,
    })),
  ];
  const tiles = refs
    .filter((ref) => metricKey(ref) in run.summary.metrics)
    .map((ref) => kpiTile(labelOf(ref, model), estimateOf(run, ref), unitOf(ref, run)));
  return `<div class="grid">${tiles.join("")}</div>`;
}

interface Frame {
  readonly w: number;
  readonly h: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

const frame = (w: number): Frame => ({ w, h: 200, left: 48, right: 12, top: 10, bottom: 28 });

/** Round axis ticks covering [lo, hi]: 1, 2 or 5 times a power of ten apart. */
function ticks(lo: number, hi: number, most = 5): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / most;
  // The power of ten at or below raw, by multiplying only (exact in every runtime).
  let pow = 1;
  while (pow * 10 <= raw) pow *= 10;
  while (pow > raw) pow /= 10;
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step)
    out.push(Number(v.toPrecision(12)));
  return out;
}

function axes(f: Frame, x: Scale, y: Scale, xTitle: string): string {
  const parts: string[] = [];
  for (const v of y.ticks) {
    const py = y.at(v);
    parts.push(
      `<line x1="${f.left}" x2="${f.w - f.right}" y1="${at(py)}" y2="${at(py)}" stroke="${GRID}"/>`,
      `<text x="${f.left - 6}" y="${at(py + 4)}" text-anchor="end">${num(v)}</text>`,
    );
  }
  for (const v of x.ticks) {
    parts.push(
      `<text x="${at(x.at(v))}" y="${f.h - f.bottom + 16}" text-anchor="middle">${num(v)}</text>`,
    );
  }
  parts.push(
    `<line x1="${f.left}" x2="${f.w - f.right}" y1="${f.h - f.bottom}" y2="${f.h - f.bottom}" stroke="${AXIS}"/>`,
    `<text x="${f.w - f.right}" y="${f.h - 2}" text-anchor="end">${esc(xTitle)}</text>`,
  );
  return parts.join("");
}

interface Scale {
  readonly ticks: readonly number[];
  at(v: number): number;
}

function scale(lo: number, hi: number, from: number, to: number): Scale {
  const t = ticks(lo, hi);
  const a = Math.min(lo, t[0] ?? lo);
  const b = Math.max(hi, t.at(-1) ?? hi);
  const span = b - a || 1;
  return { ticks: t, at: (v) => from + ((v - a) / span) * (to - from) };
}

const svg = (f: Frame, label: string, body: string) =>
  `<svg viewBox="0 0 ${f.w} ${f.h}" role="img" aria-label="${esc(label)}">${body}</svg>`;

/** A dataset across replications: interval samples line up, so mean and band; change samples do not. */
interface Line {
  readonly name: string;
  readonly times: readonly number[];
  readonly mean: readonly number[];
  readonly band: readonly ({ lower: number; upper: number } | null)[];
  readonly step: boolean;
}

function lineOf(name: string, all: readonly DatasetSeries[]): Line {
  const first = all[0] as DatasetSeries;
  if (first.sampling === "change") {
    return { name, times: first.timesSeconds, mean: first.values, band: [], step: true };
  }
  const n = Math.min(...all.map((s) => s.values.length));
  const bands = Array.from({ length: n }, (_, i) =>
    estimate(all.map((s) => s.values[i] as number)),
  );
  // A t interval from few replications can reach values the dataset never takes (a negative
  // queue); the band is drawn within the range the replications recorded.
  const seen = all.flatMap((s) => s.values);
  const lo = Math.min(...seen);
  const hi = Math.max(...seen);
  const clip = (v: number) => Math.min(hi, Math.max(lo, v));
  return {
    name,
    times: first.timesSeconds.slice(0, n),
    mean: bands.map((e) => (e.kind === "empty" ? 0 : e.mean)),
    band: bands.map((e) =>
      e.kind === "interval" ? { lower: clip(e.ci.lower), upper: clip(e.ci.upper) } : null,
    ),
    step: false,
  };
}

const recorded = (run: RunRecord, id: string): DatasetSeries[] =>
  run.replications.flatMap((r) => {
    const s = (r.datasets as Readonly<Record<string, DatasetSeries>> | undefined)?.[id];
    return s === undefined ? [] : [s];
  });

const hours = (s: number) => s / 3600;

function timePlot(run: RunRecord, model: Model, ids: readonly string[], width: number): string {
  const f = frame(width);
  const lines = ids.flatMap((id) => {
    const all = recorded(run, id);
    const name = model.datasets?.find((d) => d.id === id)?.name ?? id;
    return all.length === 0 ? [] : [lineOf(name, all)];
  });
  const missing = ids.filter((id) => recorded(run, id).length === 0);
  if (lines.length === 0) return note(`This run recorded none of: ${ids.join(", ")}.`);
  const end = hours(
    run.manifest.settings.horizon.value * unitSeconds(run.manifest.settings.horizon.unit),
  );
  const values = lines.flatMap((l) => [
    ...l.mean,
    ...l.band.flatMap((b) => (b === null ? [] : [b.lower, b.upper])),
  ]);
  const x = scale(0, end, f.left, f.w - f.right);
  const y = scale(Math.min(0, ...values), Math.max(...values, 1e-9), f.h - f.bottom, f.top);
  const body = lines.map((l, i) => {
    const colour = SERIES[i % SERIES.length];
    const dash = DASH[i % DASH.length] ? ` stroke-dasharray="${DASH[i % DASH.length]}"` : "";
    const pts: string[] = [];
    l.times.forEach((t, k) => {
      const px = at(x.at(hours(t)));
      const py = at(y.at(l.mean[k] as number));
      if (l.step && k > 0) pts.push(`${px},${at(y.at(l.mean[k - 1] as number))}`);
      pts.push(`${px},${py}`);
    });
    if (l.step && l.times.length > 0)
      pts.push(`${at(x.at(end))},${at(y.at(l.mean.at(-1) as number))}`);
    const shown = l.band.flatMap((b, k) => (b === null ? [] : [[k, b] as const]));
    const band =
      shown.length > 1
        ? `<polygon fill="${colour}" fill-opacity="0.12" points="${[
            ...shown.map(
              ([k, b]) => `${at(x.at(hours(l.times[k] as number)))},${at(y.at(b.upper))}`,
            ),
            ...shown
              .slice()
              .reverse()
              .map(([k, b]) => `${at(x.at(hours(l.times[k] as number)))},${at(y.at(b.lower))}`),
          ].join(" ")}"/>`
        : "";
    return `${band}<polyline fill="none" stroke="${colour}" stroke-width="1.5"${dash} points="${pts.join(" ")}"/>`;
  });
  const legend = lines
    .map((l, i) => {
      const dash = DASH[i % DASH.length] ? ` stroke-dasharray="${DASH[i % DASH.length]}"` : "";
      return `<span><svg viewBox="0 0 24 8" class="sw" aria-hidden="true"><line x1="0" x2="24" y1="4" y2="4" stroke="${SERIES[i % SERIES.length]}" stroke-width="2"${dash}/></svg>${esc(l.name)}${l.step ? " (replication 1, as recorded)" : ""}</span>`;
    })
    .join("");
  const label = `Time plot of ${lines.map((l) => l.name).join(", ")}`;
  const gaps = missing.length > 0 ? note(`Not recorded by this run: ${missing.join(", ")}.`) : "";
  const banded = lines.some((l) => l.band.some((b) => b !== null))
    ? "Shaded: 95% interval across replications."
    : "";
  return `<div class="legend">${legend}</div>${svg(f, label, axes(f, x, y, "hours") + body.join(""))}${banded ? `<p class="cap">${banded}</p>` : ""}${gaps}`;
}

function unitSeconds(unit: "ms" | "s" | "min" | "h"): number {
  return { ms: 0.001, s: 1, min: 60, h: 3600 }[unit];
}

function histogram(run: RunRecord, model: Model, id: string, bins: number, width: number): string {
  const f = frame(width);
  const all = recorded(run, id);
  const name = model.datasets?.find((d) => d.id === id)?.name ?? id;
  if (all.length === 0) return note(`This run did not record ${id}.`);
  const values = all.flatMap((s) => s.values);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const widthOf = hi > lo ? (hi - lo) / bins : 1;
  const counts = new Array<number>(bins).fill(0);
  for (const v of values) {
    const i = Math.min(bins - 1, Math.floor((v - lo) / widthOf));
    counts[i] = (counts[i] ?? 0) + 1;
  }
  const x = scale(lo, hi > lo ? hi : lo + 1, f.left, f.w - f.right);
  const y = scale(0, Math.max(...counts), f.h - f.bottom, f.top);
  const bars = counts
    .map((c, i) => {
      const x0 = x.at(lo + i * widthOf);
      const x1 = x.at(lo + (i + 1) * widthOf);
      const y0 = y.at(c);
      return `<rect x="${at(x0 + 0.5)}" y="${at(y0)}" width="${at(Math.max(0, x1 - x0 - 1))}" height="${at(f.h - f.bottom - y0)}" fill="${SERIES[1]}"/>`;
    })
    .join("");
  const sampling =
    all[0]?.sampling === "interval"
      ? "each sample counts once, so the bars are shares of time"
      : "each change counts once, however long it held";
  return `${svg(f, `Histogram of ${name}`, axes(f, x, y, name) + bars)}<p class="cap">${esc(`${values.length} values from ${all.length} replication(s); ${sampling}.`)}</p>`;
}

function bars(run: RunRecord, model: Model, refs: readonly MetricRef[], width: number): string {
  const rowH = 22;
  const f: Frame = {
    w: width,
    h: 16 + refs.length * rowH + 24,
    left: Math.min(200, Math.round(width * 0.42)),
    right: 60,
    top: 8,
    bottom: 24,
  };
  const rows = refs.map((ref) => ({ ref, e: estimateOf(run, ref) }));
  const highs = rows.map(({ e }) =>
    e.kind === "interval" ? e.ci.upper : e.kind === "empty" ? 0 : e.mean,
  );
  const lows = rows.map(({ e }) => (e.kind === "interval" ? e.ci.lower : 0));
  const x = scale(Math.min(0, ...lows), Math.max(...highs, 1e-9), f.left, f.w - f.right);
  const body = rows
    .map(({ ref, e }, i) => {
      const cy = f.top + i * rowH + rowH / 2;
      const label = `<text x="${f.left - 8}" y="${at(cy + 4)}" text-anchor="end">${esc(labelOf(ref, model))}</text>`;
      if (e.kind === "empty")
        return `${label}<text x="${f.left + 4}" y="${at(cy + 4)}">no data</text>`;
      const x0 = x.at(0);
      const x1 = x.at(e.mean);
      const bar = `<rect x="${at(Math.min(x0, x1))}" y="${at(cy - 7)}" width="${at(Math.abs(x1 - x0))}" height="14" fill="${SERIES[0]}"/>`;
      const whisker =
        e.kind === "interval"
          ? `<line x1="${at(x.at(e.ci.lower))}" x2="${at(x.at(e.ci.upper))}" y1="${at(cy)}" y2="${at(cy)}" stroke="${SERIES[3]}" stroke-width="1.5"/>`
          : "";
      const unit = unitOf(ref, run);
      const value = `<text x="${at(Math.max(x1, x.at(e.kind === "interval" ? e.ci.upper : e.mean)) + 6)}" y="${at(cy + 4)}">${num(e.mean)}${unit ? ` ${esc(unit)}` : ""}</text>`;
      return label + bar + whisker + value;
    })
    .join("");
  const ticksMarkup = x.ticks
    .map((v) => `<text x="${at(x.at(v))}" y="${f.h - 6}" text-anchor="middle">${num(v)}</text>`)
    .join("");
  return `${svg(f, `Bars of ${refs.length} metrics`, body + ticksMarkup)}<p class="cap">Bars: mean; line: 95% interval across replications.</p>`;
}

const note = (text: string) => `<p class="cap">${esc(text)}</p>`;

/** One dashboard as a three-column grid of tiles, each drawn from this run. */
export function dashboardHtml(run: RunRecord, model: Model, d: Dashboard): string {
  const tiles = d.items.map((item) => {
    const width = 320 * item.width;
    const c = item.chart;
    const content =
      c.kind === "kpi"
        ? kpiTile(
            item.title ?? labelOf(c.metric, model),
            estimateOf(run, c.metric),
            unitOf(c.metric, run),
          )
        : c.kind === "timePlot"
          ? timePlot(run, model, c.datasets, width)
          : c.kind === "histogram"
            ? histogram(run, model, c.dataset, c.bins, width)
            : bars(run, model, c.metrics, width);
    const title = c.kind === "kpi" || item.title === undefined ? "" : `<h4>${esc(item.title)}</h4>`;
    return `<figure class="tile w${item.width}">${title}${content}</figure>`;
  });
  return `<h3>${esc(d.name)}</h3><div class="dash">${tiles.join("")}</div>`;
}

/** CSS for the report's tiles and charts; part of the page's one inline style sheet. */
export const CHART_CSS =
  ".grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;margin:.5rem 0 1.5rem}.kpi{border:1px solid #ddd;padding:10px 12px}.kpi .k{color:#52525B}.kpi .v{font-size:24px;font-variant-numeric:tabular-nums}.kpi .u,.kpi .s{color:#62626C;font-size:12px}.dash{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:.5rem 0 1.5rem}.tile{margin:0;border:1px solid #ddd;padding:10px}.tile .kpi{border:0;padding:0}.tile h4{margin:0 0 6px;font-size:14px}.w2{grid-column:span 2}.w3{grid-column:span 3}svg{width:100%;height:auto;font:11px system-ui,sans-serif;fill:#62626C}.legend{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px}.sw{width:24px;height:8px;margin-right:4px}.cap{color:#62626C;font-size:12px;margin:4px 0 0}@media (max-width:700px){.dash{grid-template-columns:1fr}.w2,.w3{grid-column:auto}}";
