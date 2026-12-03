import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  cssVar,
  cx,
  SegmentedControl,
  STATE_TOKEN,
  Stat,
  StateLegend,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
  useToast,
} from "@unbuilt/ui";
import { Download, FileText, History, Info, Sparkles } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { source } from "../../data/source.ts";
import {
  type ExperimentResults,
  type KpiDefinition,
  type ObjectiveKpi,
  type ScenarioResult,
  UTIL_STATES,
  type UtilState,
} from "../../data/types.ts";
import { fmt, fmtSigned } from "../../lib/format.ts";
import {
  type Comparison,
  compare,
  estimate,
  pairedDifference,
  type Verdict,
} from "../../lib/stats.ts";
import { t } from "../../locales/t.ts";
import { useDoc, useModel } from "../../state/model-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { type ChartOption, EChart } from "./EChart.tsx";
import { useExperimentResults } from "./results-store.ts";
import { seriesStyle } from "./series.ts";

const VERDICT_CLASS: Record<Verdict, string> = {
  better: "text-success",
  worse: "text-danger",
  unclear: "text-muted-foreground",
};

export function ResultsView() {
  const results = useExperimentResults();
  const setTab = useUi((s) => s.setTab);
  if (results === null) {
    return (
      <div className="mx-auto flex max-w-6xl flex-col items-start gap-3 px-8 py-6">
        <h2 className="text-20 font-semibold">{t("results.title")}</h2>
        <p className="text-13 text-muted-foreground">{t("results.empty")}</p>
        <Button variant="secondary" size="md" onClick={() => setTab("experiments")}>
          {t("results.openExperiments")}
        </Button>
      </div>
    );
  }
  return <ResultsBody results={results} />;
}

/** Says when the results describe a different model than the one being edited. */
function StaleNotice({ results }: { results: ExperimentResults }) {
  const doc = useDoc();
  const current = useMemo(() => source.modelHash(doc), [doc]);
  if (current === results.provenance.modelHash) return null;
  const { revision } = results.provenance;
  return (
    <Alert role="status" data-handle="results:stale">
      <History aria-hidden />
      <AlertTitle>
        {revision === null ? t("results.staleUnknown") : t("results.stale", { revision })}
      </AlertTitle>
      <AlertDescription>{t("results.staleHint")}</AlertDescription>
    </Alert>
  );
}

function ResultsBody({ results }: { results: ExperimentResults }) {
  const project = useModel((s) => s.project);
  const theme = useUi((s) => s.theme);
  const toast = useToast();
  const name = (id: string) => project.scenarios.find((s) => s.id === id)?.name ?? id;
  const [base, ...cands] = results.scenarios;
  const [focus, setFocus] = useState(cands[0]?.scenario ?? "");
  const focused = results.scenarios.find((s) => s.scenario === focus) ?? base;
  // biome-ignore lint/correctness/useExhaustiveDependencies: theme changes the CSS variables the options read
  const utilization = useMemo(
    () => (focused ? utilizationOption(focused) : null),
    [focused, theme],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: theme changes the CSS variables the options read
  const wip = useMemo(() => wipOption(results.scenarios, name), [results, theme]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: theme changes the CSS variables the options read
  const histogram = useMemo(() => histogramOption(results.scenarios, name), [results, theme]);
  if (!base || !utilization) return null;
  const shown = focused ?? base;
  const best = bestObserved(results);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 px-8 py-6" data-theme-key={theme}>
      <header className="flex items-start justify-between gap-6">
        <div className="flex flex-col gap-1">
          <h2 className="text-20 font-semibold">{t("results.title")}</h2>
          <p className="font-mono text-12 text-muted-foreground tnum">
            {t("results.subtitle", {
              reps: results.replications,
              scenarios: results.scenarios.length,
              from: results.seeds[0] ?? 0,
              to: results.seeds[results.seeds.length - 1] ?? 0,
            })}
            {results.provenance.revision !== null &&
              ` · ${t("results.ranOn", { revision: results.provenance.revision })}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            size="md"
            variant="secondary"
            onClick={() => download("results.csv", toCsv(results, name), "text/csv")}
            data-handle="results:export-csv"
          >
            <Download />
            {t("results.exportCsv")}
          </Button>
          <Button
            size="md"
            variant="secondary"
            onClick={() =>
              download("results.json", JSON.stringify(results, null, 2), "application/json")
            }
            data-handle="results:export-json"
          >
            <Download />
            {t("results.exportJson")}
          </Button>
          <Button
            size="md"
            variant="ghost"
            onClick={() =>
              toast({
                title: t("results.reportPending"),
                description: t("results.reportPendingBody"),
              })
            }
            data-handle="results:export-report"
          >
            <FileText />
            {t("results.exportReport")}
          </Button>
        </div>
      </header>

      <StaleNotice results={results} />

      <section aria-labelledby="kpi-summary" className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <h3 id="kpi-summary" className="text-13 font-medium">
            {t("results.summaryTitle", { name: name(shown.scenario) })}
          </h3>
          <SegmentedControl
            size="sm"
            aria-label={t("results.scenarioPicker")}
            value={focus}
            onValueChange={setFocus}
            options={results.scenarios.map((s) => ({
              value: s.scenario,
              label: name(s.scenario),
            }))}
          />
        </div>
        <div className="grid auto-cols-fr grid-flow-col rounded-panel bg-surface-1 edge">
          {results.kpis.map((k, i) => (
            <KpiStat
              key={k.key}
              kpi={k}
              scenario={shown}
              baseline={base}
              className={cx(i < results.kpis.length - 1 && "edge-r")}
            />
          ))}
        </div>
      </section>

      {best && (
        <div className="flex items-start gap-3 rounded-panel bg-surface-1 p-4 edge" role="note">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
          <div className="flex flex-col gap-0.5 text-13">
            <span>
              {t("results.bestObserved", {
                kpi: best.kpi.label,
                name: name(best.scenario),
                delta: fmtSigned(best.diff.mean, best.kpi.decimals),
                unit: best.kpi.unit,
                half: fmt(best.diff.half ?? 0, best.kpi.decimals),
              })}
            </span>
            <span className="text-12 text-muted-foreground">
              {t("results.notOptimum", { n: results.scenarios.length })}
            </span>
          </div>
        </div>
      )}

      <section aria-labelledby="kpi-table" className="flex flex-col gap-2">
        <h3 id="kpi-table" className="text-13 font-medium">
          {t("results.kpiTitle")}
        </h3>
        <div className="overflow-hidden rounded-panel bg-surface-1 edge">
          <Table className="w-full text-13">
            <TableHeader>
              <TableRow className="h-8 text-left text-12 text-muted-foreground hover:bg-transparent">
                <TableHead className="w-56 px-3 font-normal">{t("results.colScenario")}</TableHead>
                <TableHead className="px-3 text-right font-normal">
                  {t("results.colMean")}
                </TableHead>
                <TableHead className="px-3 text-right font-normal">
                  {t("results.colDiff")}
                </TableHead>
                <TableHead className="w-72 px-3 font-normal">{t("results.colReps")}</TableHead>
              </TableRow>
            </TableHeader>
            {results.kpis.map((k) => (
              <KpiRows key={k.key} kpi={k} results={results} name={name} />
            ))}
          </Table>
        </div>
        <p className="text-11 text-faint">{t("results.ciNote")}</p>
      </section>

      <section className="grid grid-cols-2 gap-4">
        <ChartCard
          title={t("results.utilTitle", { name: name(shown.scenario) })}
          aside={<StateLegend states={UTIL_STATES} label={(s) => t(`state.${s}`)} />}
        >
          <EChart
            label={t("results.utilTitle", { name: name(shown.scenario) })}
            height={220}
            option={utilization}
          />
        </ChartCard>
        <ChartCard title={t("results.wipTitle")}>
          <EChart label={t("results.wipTitle")} height={220} option={wip} />
        </ChartCard>
        <ChartCard title={t("results.ctTitle")} className="col-span-2">
          <EChart label={t("results.ctTitle")} height={220} option={histogram} />
        </ChartCard>
      </section>
    </div>
  );
}

function KpiRows({
  kpi,
  results,
  name,
}: {
  kpi: KpiDefinition;
  results: ExperimentResults;
  name: (id: string) => string;
}) {
  const base = results.scenarios[0];
  if (!base) return null;
  const all = results.scenarios.flatMap((s) => s.values[kpi.key]);
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  return (
    <TableBody className="hairline-b last:shadow-none">
      <TableRow className="h-8">
        <TableCell colSpan={4} className="px-3 pt-2">
          <span className="flex items-center gap-1.5 text-12 font-medium">
            {kpi.label}
            {kpi.unit && <span className="font-normal text-faint">{kpi.unit}</span>}
            <Tooltip content={<span className="max-w-xs">{kpi.definition}</span>} side="right">
              <Info className="size-3.5 text-faint" aria-label={kpi.definition} tabIndex={0} />
            </Tooltip>
            <span className="font-normal text-faint">
              ·{" "}
              {kpi.objective === null
                ? t("results.reported")
                : kpi.objective === "maximize"
                  ? t("results.higherBetter")
                  : t("results.lowerBetter")}
            </span>
          </span>
        </TableCell>
      </TableRow>
      {results.scenarios.map((s, i) => {
        const e = estimate(s.values[kpi.key]);
        const c =
          i === 0 ? null : compare(kpi, pairedDifference(s.values[kpi.key], base.values[kpi.key]));
        const series = seriesStyle(i);
        return (
          <TableRow key={s.scenario} className="h-8">
            <TableCell className="px-3 pl-6 text-muted-foreground">
              <span className="flex items-center gap-2">
                <SeriesSwatch index={i} />
                {name(s.scenario)}
              </span>
            </TableCell>
            <TableCell className="px-3 text-right font-mono text-12 tnum">
              {fmt(e.mean, kpi.decimals)}
              <span className="text-faint">
                {" "}
                ± {e.half === null ? "—" : fmt(e.half, kpi.decimals)}
              </span>
            </TableCell>
            <TableCell className="px-3 text-right font-mono text-12 tnum">
              {c ? (
                <span className={comparisonClass(c)}>
                  {fmtSigned(c.difference.mean, kpi.decimals)}
                  <span className="text-faint"> ± {fmt(c.difference.half ?? 0, kpi.decimals)}</span>
                  {c.kind === "verdict" && c.verdict !== "unclear" && (
                    <span className="ml-1.5 font-sans text-11">{t(`results.${c.verdict}`)}</span>
                  )}
                </span>
              ) : (
                <span className="text-faint">{t("results.reference")}</span>
              )}
            </TableCell>
            <TableCell className="px-3">
              <DotStrip
                values={s.values[kpi.key]}
                lo={lo}
                hi={hi}
                mean={e.mean}
                color={`var(--${series.token})`}
              />
            </TableCell>
          </TableRow>
        );
      })}
    </TableBody>
  );
}

function KpiStat({
  kpi,
  scenario,
  baseline,
  className,
}: {
  kpi: KpiDefinition;
  scenario: ScenarioResult;
  baseline: ScenarioResult;
  className?: string;
}) {
  const e = estimate(scenario.values[kpi.key]);
  const isBase = scenario.scenario === baseline.scenario;
  const c = isBase
    ? null
    : compare(kpi, pairedDifference(scenario.values[kpi.key], baseline.values[kpi.key]));
  return (
    <Stat
      className={cx("px-4 py-3", className)}
      label={kpi.label}
      value={fmt(e.mean, kpi.decimals)}
      unit={kpi.unit}
      detail={
        c ? (
          <span className={comparisonClass(c)}>
            {t(`results.stat.${c.kind === "verdict" ? c.verdict : "difference"}`, {
              delta: fmtSigned(c.difference.mean, kpi.decimals),
              half: fmt(c.difference.half ?? 0, kpi.decimals),
            })}
          </span>
        ) : (
          t("results.stat.reference", { half: fmt(e.half, kpi.decimals) })
        )
      }
    />
  );
}

/** Colour only for a verdict; a plain difference stays neutral. */
const comparisonClass = (c: Comparison) =>
  c.kind === "verdict" ? VERDICT_CLASS[c.verdict] : "text-muted-foreground";

/** A short line in the series colour and dash, matching the chart legends. */
function SeriesSwatch({ index }: { index: number }) {
  const s = seriesStyle(index);
  return (
    <svg viewBox="0 0 16 4" className="h-1 w-4 shrink-0" aria-hidden>
      <line
        x1={0}
        x2={16}
        y1={2}
        y2={2}
        stroke={`var(--${s.token})`}
        strokeWidth={2}
        strokeDasharray={s.svgDash}
      />
    </svg>
  );
}

function DotStrip({
  values,
  lo,
  hi,
  mean,
  color,
}: {
  values: readonly number[];
  lo: number;
  hi: number;
  mean: number;
  color: string;
}) {
  const W = 260;
  const pad = 4;
  const x = (v: number) => pad + ((v - lo) / Math.max(1e-9, hi - lo)) * (W - pad * 2);
  return (
    <svg
      viewBox={`0 0 ${W} 16`}
      className="h-4 w-full"
      role="img"
      aria-label={t("results.dotStrip", { n: values.length })}
    >
      <line x1={pad} x2={W - pad} y1={8} y2={8} stroke="var(--line-strong)" />
      {values.map((v, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: replication index is the identity
        <circle key={i} cx={x(v)} cy={8} r={2.5} fill={color} fillOpacity={0.75} />
      ))}
      <line x1={x(mean)} x2={x(mean)} y1={2} y2={14} stroke="var(--text)" strokeWidth={1.25} />
    </svg>
  );
}

function ChartCard({
  title,
  aside,
  children,
  className,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("flex flex-col gap-2 rounded-panel bg-surface-1 p-4 edge", className)}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-13 font-medium">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/* ---------------- chart options ---------------- */

function axisBase() {
  return {
    axisLine: { lineStyle: { color: cssVar("line-strong") } },
    axisTick: { show: false },
    axisLabel: {
      color: cssVar("text-faint"),
      fontSize: 11,
      fontFamily: "JetBrains Mono Variable, monospace",
    },
    splitLine: { lineStyle: { color: cssVar("line") } },
    nameTextStyle: { color: cssVar("text-faint"), fontSize: 11 },
  };
}

function tooltip() {
  return {
    trigger: "axis",
    backgroundColor: cssVar("surface-2"),
    borderColor: cssVar("line-strong"),
    textStyle: { color: cssVar("text"), fontSize: 12 },
    axisPointer: {
      lineStyle: { color: cssVar("line-strong") },
      shadowStyle: { color: cssVar("hover") },
    },
  };
}

/** Scenario legend: line icons inherit each series' colour and dash. */
const legend = () => ({
  top: 0,
  right: 0,
  itemWidth: 20,
  itemHeight: 8,
  textStyle: { color: cssVar("text-muted"), fontSize: 11 },
});

/** Fill pattern per state, painted in the card colour over the state fill. Busy stays solid. */
function stateDecal(state: UtilState) {
  const color = cssVar("surface-1");
  switch (state) {
    case "busy":
      return undefined;
    case "blocked":
      return {
        color,
        symbol: "rect",
        dashArrayX: [1, 0],
        dashArrayY: [2, 3],
        rotation: Math.PI / 4,
      };
    case "starved":
      return { color, symbol: "circle", symbolSize: 0.6, dashArrayX: [[3, 3]], dashArrayY: [3, 1] };
    case "down":
      return {
        color,
        symbol: "rect",
        dashArrayX: [1, 0],
        dashArrayY: [1.5, 2.5],
        rotation: -Math.PI / 4,
      };
    case "offShift":
      return { color, symbol: "rect", dashArrayX: [1, 0], dashArrayY: [1, 4] };
  }
}

function utilizationOption(s: ScenarioResult): ChartOption {
  return {
    animationDuration: 300,
    grid: { left: 84, right: 12, top: 8, bottom: 24 },
    tooltip: {
      ...tooltip(),
      axisPointer: { type: "shadow" },
      valueFormatter: (v: number) => `${fmt(v * 100, 1)}%`,
    },
    xAxis: {
      type: "value",
      max: 1,
      ...axisBase(),
      axisLabel: { ...axisBase().axisLabel, formatter: (v: number) => `${v * 100}%` },
    },
    yAxis: {
      type: "category",
      data: s.utilizationByBlock.map((b) => b.block),
      ...axisBase(),
      axisLabel: { color: cssVar("text-muted"), fontSize: 12 },
    },
    series: UTIL_STATES.map((st) => ({
      name: t(`state.${st}`),
      type: "bar",
      stack: "state",
      barWidth: 14,
      itemStyle: { color: cssVar(STATE_TOKEN[st]), borderRadius: 0, decal: stateDecal(st) },
      emphasis: { focus: "series" },
      data: s.utilizationByBlock.map((b) => b[st]),
    })),
  };
}

function wipOption(
  scenarios: readonly ScenarioResult[],
  name: (id: string) => string,
): ChartOption {
  return {
    animationDuration: 300,
    grid: { left: 36, right: 12, top: 28, bottom: 28 },
    legend: { ...legend(), data: scenarios.map((s) => name(s.scenario)) },
    tooltip: { ...tooltip(), valueFormatter: (v: number) => fmt(v, 1) },
    xAxis: {
      type: "value",
      name: "h",
      nameLocation: "end",
      ...axisBase(),
      splitLine: { show: false },
      axisLabel: { ...axisBase().axisLabel, formatter: (v: number) => fmt(v, 0) },
    },
    yAxis: { type: "value", ...axisBase() },
    series: scenarios.flatMap((s, i) => {
      const { token, dash } = seriesStyle(i);
      const color = cssVar(token);
      return [
        {
          name: `${name(s.scenario)} lo`,
          type: "line",
          stack: `band${i}`,
          data: s.wipSeries.map((p) => [p.t, p.lo]),
          lineStyle: { opacity: 0 },
          symbol: "none",
          silent: true,
          tooltip: { show: false },
        },
        {
          name: `${name(s.scenario)} band`,
          type: "line",
          stack: `band${i}`,
          data: s.wipSeries.map((p) => [p.t, p.hi - p.lo]),
          lineStyle: { opacity: 0 },
          areaStyle: { color, opacity: 0.1 },
          symbol: "none",
          silent: true,
          tooltip: { show: false },
        },
        {
          name: name(s.scenario),
          type: "line",
          data: s.wipSeries.map((p) => [p.t, p.mean]),
          symbol: "none",
          lineStyle: { width: 1.5, color, type: dash },
          itemStyle: { color },
        },
      ];
    }),
  };
}

function histogramOption(
  scenarios: readonly ScenarioResult[],
  name: (id: string) => string,
): ChartOption {
  const all = scenarios.flatMap((s) => s.cycleTimes);
  const max = Math.ceil(Math.max(...all) / 2) * 2;
  const bins = Array.from({ length: max / 2 }, (_, i) => i * 2);
  return {
    animationDuration: 300,
    grid: { left: 36, right: 12, top: 28, bottom: 28 },
    legend: legend(),
    tooltip: { ...tooltip(), valueFormatter: (v: number) => `${fmt(v * 100, 1)}%` },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: bins.map((b) => `${b}`),
      name: "min",
      ...axisBase(),
      splitLine: { show: false },
    },
    yAxis: {
      type: "value",
      ...axisBase(),
      axisLabel: { ...axisBase().axisLabel, formatter: (v: number) => `${fmt(v * 100, 0)}%` },
    },
    series: scenarios.map((s, i) => {
      const counts = bins.map(
        (b) => s.cycleTimes.filter((c) => c >= b && c < b + 2).length / s.cycleTimes.length,
      );
      const { token, dash } = seriesStyle(i);
      const color = cssVar(token);
      return {
        name: name(s.scenario),
        type: "line",
        step: "middle",
        symbol: "none",
        data: counts,
        lineStyle: { width: 1.5, color, type: dash },
        itemStyle: { color },
        areaStyle: { color, opacity: 0.08 },
      };
    }),
  };
}

/* ---------------- helpers ---------------- */

/** The candidate that moved the first declared objective furthest its way; none without an objective. */
function bestObserved(results: ExperimentResults) {
  const base = results.scenarios[0];
  const kpi = results.kpis.find((k): k is ObjectiveKpi => k.objective !== null);
  if (!base || !kpi) return null;
  const sign = kpi.objective === "maximize" ? 1 : -1;
  const diffs = results.scenarios.slice(1).map((s) => ({
    kpi,
    scenario: s.scenario,
    diff: pairedDifference(s.values[kpi.key], base.values[kpi.key]),
  }));
  return diffs.sort((a, b) => sign * (b.diff.mean - a.diff.mean))[0] ?? null;
}

function toCsv(results: ExperimentResults, name: (id: string) => string): string {
  const rows = [`scenario,replication,seed,${results.kpis.map((k) => k.key).join(",")}`];
  for (const s of results.scenarios) {
    for (let r = 0; r < results.replications; r++) {
      rows.push(
        [
          JSON.stringify(name(s.scenario)),
          r + 1,
          results.seeds[r] ?? "",
          ...results.kpis.map((k) => s.values[k.key][r]?.toFixed(4) ?? ""),
        ].join(","),
      );
    }
  }
  return `${rows.join("\n")}\n`;
}

function download(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
