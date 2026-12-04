import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cellTint,
  cx,
  Menu,
  SegmentedControl,
  Select,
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
} from "@torvel/ui";
import {
  ChevronDown,
  ChevronRight,
  CircleSlash,
  Download,
  FileText,
  History,
  Info,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { source } from "../../data/source.ts";
import {
  type ExperimentProgress,
  type ExperimentResults,
  type KpiDefinition,
  type ScenarioResult,
  UTIL_STATES,
} from "../../data/types.ts";
import { fmt } from "../../lib/format.ts";
import { deltaUnit, intervalDecimals, quantity, signedInterval } from "../../lib/quantity.ts";
import { type Comparison, estimate, objectiveReading } from "../../lib/stats.ts";
import { t } from "../../locales/t.ts";
import { useDoc, useModel } from "../../state/model-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { SweepHeatmap } from "../experiments/GridHeatmap.tsx";
import { experimentInFlight } from "../experiments/progress.ts";
import { useExperimentProgress } from "../experiments/progress-store.ts";
import { ResultsBodySkeleton } from "../skeletons.tsx";
import {
  chartSeries,
  replicationMeansHeight,
  replicationMeansOption,
  utilizationOption,
  wipOption,
} from "./charts.ts";
import { useResultsDetails } from "./details-store.ts";
import { EChart } from "./EChart.tsx";
import {
  anyHeat,
  comparisonHeat,
  comparisonOf,
  comparisons,
  largestDifference,
  largestJudged,
  verdictLegendGradient,
} from "./heat.ts";
import { familyText, levelText } from "./judgement.ts";
import { ObjectiveVerdictNote } from "./ObjectiveVerdictNote.tsx";
import { useExperimentResults } from "./results-store.ts";
import { seriesStyle } from "./series.ts";

/** The utilization chart's segments: the measured states, then idle as the rest to 100%. */
const UTIL_CHART_STATES = [...UTIL_STATES, "idle"] as const;

/** Above this many scenarios the picker is a select: segments would crowd out the title. */
const SEGMENTED_MAX = 3;

export function ResultsView() {
  const results = useExperimentResults();
  const progress = useExperimentProgress();
  if (results === null) return <ResultsPending progress={progress} />;
  return <ResultsBody results={results} />;
}

/**
 * Results before any exist. While an experiment is under way the page says how far it is, in the
 * shape the results will take; only with nothing running does it say none has finished.
 */
export function ResultsPending({ progress }: { progress: ExperimentProgress }) {
  const setTab = useUi((s) => s.setTab);
  const inFlight = experimentInFlight(progress);
  return (
    <div
      className="mx-auto flex max-w-6xl flex-col gap-6 px-8 py-6"
      data-handle="results:pending"
      data-status={progress.status}
    >
      <header className="flex flex-col items-start gap-3">
        <h2 className="text-20 font-semibold">{t("results.title")}</h2>
        <p className="text-13 text-muted-foreground" role="status">
          {resultsPendingCopy(progress)}
        </p>
        <Button variant="secondary" size="md" onClick={() => setTab("experiments")}>
          {t("results.openExperiments")}
        </Button>
      </header>
      {inFlight && <ResultsBodySkeleton />}
    </div>
  );
}

/** What Results says with no results yet, for each state of the experiment. */
export function resultsPendingCopy(p: ExperimentProgress): string {
  switch (p.status) {
    case "idle":
    case "completed":
      return t("results.empty");
    case "starting":
      return t("results.pendingStarting");
    case "running":
      return t("results.pendingRunning", { done: p.completed, count: p.total });
    case "summarizing":
      return t("results.pendingSummarizing");
    case "cancelled":
      return t("results.pendingCancelled");
    case "failed":
      return t("results.pendingFailed");
  }
}

/** Says the statistics cover fewer replications than planned (a cancelled experiment). */
function PartialNotice({ results }: { results: ExperimentResults }) {
  if (results.partial === null) return null;
  return (
    <Alert role="status" data-handle="results:partial">
      <CircleSlash aria-hidden />
      <AlertTitle>{t("results.partial", results.partial)}</AlertTitle>
      <AlertDescription>{t("results.partialHint")}</AlertDescription>
    </Alert>
  );
}

/** Where a newer experiment stands, over results from an earlier one. */
function NewerRunNotice() {
  const p = useExperimentProgress();
  if (!experimentInFlight(p)) return null;
  return (
    <Alert role="status" data-handle="results:newer-running">
      <History aria-hidden />
      <AlertTitle>{resultsPendingCopy(p)}</AlertTitle>
      <AlertDescription>{t("results.newerRunningHint")}</AlertDescription>
    </Alert>
  );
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
  const detailsOpen = useResultsDetails((s) => s.open);
  const setDetailsOpen = useResultsDetails((s) => s.setOpen);
  const name = (id: string) => project.scenarios.find((s) => s.id === id)?.name ?? id;
  const [base, ...cands] = results.scenarios;
  const [focus, setFocus] = useState(cands[0]?.scenario ?? "");
  const focused = results.scenarios.find((s) => s.scenario === focus) ?? base;
  const utilization = useMemo(
    () => (focused ? utilizationOption(theme, focused) : null),
    [focused, theme],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: scenario names come from the project
  const series = useMemo(() => chartSeries(results.scenarios, name), [results, project]);
  const wipKpi = results.kpis.find((k) => k.key === "wip");
  const ctKpi = results.kpis.find((k) => k.key === "cycleTime");
  const wip = useMemo(
    () => (wipKpi ? wipOption(theme, series.shown, wipKpi) : null),
    [theme, series, wipKpi],
  );
  const means = useMemo(
    () => (ctKpi ? replicationMeansOption(theme, series.shown, ctKpi) : null),
    [theme, series, ctKpi],
  );
  if (!base || !utilization) return null;
  const shown = focused ?? base;
  const reading = objectiveReading(results);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 px-8 py-6" data-theme-key={theme}>
      <header className="flex items-start justify-between gap-6">
        <div className="flex min-w-0 flex-col gap-2">
          <ObjectiveVerdictNote
            reading={reading}
            largest={reading ? null : largestDifference(results)}
            name={name}
            evaluated={results.scenarios.length}
          />
          <p className="pl-7 text-12 text-faint tnum">
            {t("results.subtitle", {
              replications: t("experiments.replicationCount", { count: results.replications }),
              scenarios: t("experiments.scenarioCount", { count: results.scenarios.length }),
              from: results.seeds[0] ?? 0,
              to: results.seeds[results.seeds.length - 1] ?? 0,
            })}
            {results.provenance.revision !== null &&
              ` · ${t("results.ranOn", { revision: results.provenance.revision })}`}
          </p>
        </div>
        <ExportMenu results={results} name={name} />
      </header>

      <PartialNotice results={results} />
      <NewerRunNotice />
      <StaleNotice results={results} />

      <section aria-labelledby="kpi-summary" className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <h3 id="kpi-summary" className="text-13 font-medium">
            {t("results.summaryTitle", { name: name(shown.scenario) })}
          </h3>
          {results.scenarios.length > SEGMENTED_MAX ? (
            <Select
              appearance="ghost"
              aria-label={t("results.scenarioPicker")}
              value={shown.scenario}
              onValueChange={setFocus}
              items={results.scenarios.map((s) => ({
                value: s.scenario,
                label: name(s.scenario),
              }))}
            />
          ) : (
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
          )}
        </div>
        <div className="grid auto-cols-fr grid-flow-col surface-card">
          {results.kpis.map((k, i) => (
            <KpiStat
              key={k.key}
              kpi={k}
              scenario={shown}
              comparison={comparisonOf(results, k, shown.scenario)}
              className={cx(i < results.kpis.length - 1 && "edge-r")}
            />
          ))}
        </div>
      </section>

      <Collapsible
        open={detailsOpen}
        onOpenChange={setDetailsOpen}
        className="group/details flex flex-col gap-4"
      >
        <CollapsibleTrigger
          render={
            <Button variant="ghost" size="md" className="self-start" data-handle="results:details">
              <ChevronRight
                aria-hidden
                className="transition-transform duration-150 ease-out group-data-open/details:rotate-90"
              />
              {t("results.details")}
            </Button>
          }
        />
        <CollapsibleContent className="flex flex-col gap-6">
          <section aria-labelledby="kpi-table" className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
              <h3 id="kpi-table" className="text-13 font-medium">
                {t("results.kpiTitle")}
              </h3>
              {anyHeat(results) && <HeatLegend />}
            </div>
            <div className="overflow-hidden surface-card">
              <Table className="w-full text-13">
                <TableHeader>
                  <TableRow className="h-8 text-left text-12 text-muted-foreground hover:bg-transparent">
                    <TableHead className="w-56 px-3 font-normal text-muted-foreground">
                      {t("results.colScenario")}
                    </TableHead>
                    <TableHead className="px-3 text-right font-normal text-muted-foreground">
                      <CiHeader label={t("results.colMean")} />
                    </TableHead>
                    <TableHead className="px-3 text-right font-normal text-muted-foreground">
                      <CiHeader label={t("results.colDiff")} />
                    </TableHead>
                    <TableHead className="w-72 px-3 font-normal text-muted-foreground">
                      {t("results.colReps")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                {results.kpis.map((k) => (
                  <KpiRows key={k.key} kpi={k} results={results} name={name} />
                ))}
              </Table>
            </div>
          </section>

          <SweepHeatmap results={results} name={name} />

          <section className="grid grid-cols-2 gap-4">
            <ChartCard
              title={t("results.utilTitle", { name: name(shown.scenario) })}
              aside={<StateLegend states={UTIL_CHART_STATES} label={(s) => t(`state.${s}`)} />}
            >
              <EChart
                label={t("results.utilTitle", { name: name(shown.scenario) })}
                height={220}
                option={utilization}
              />
            </ChartCard>
            {wip && (
              <ChartCard title={t("results.wipTitle")}>
                <EChart label={t("results.wipTitle")} height={220} option={wip} />
              </ChartCard>
            )}
            {means && (
              <ChartCard title={t("results.ctTitle")} className="col-span-2">
                <EChart
                  label={t("results.ctTitle")}
                  height={replicationMeansHeight(series.shown.length)}
                  option={means}
                />
                <p className="text-12 text-faint">
                  {t("results.ctCaption", { count: results.replications })}
                </p>
              </ChartCard>
            )}
            {series.omitted > 0 && (
              <p className="col-span-2 text-12 text-faint">
                {t("results.chartsOmitted", { count: series.omitted })}
              </p>
            )}
          </section>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

/** One menu for the three exports, so they don't compete with the answer for the header. */
function ExportMenu({
  results,
  name,
}: {
  results: ExperimentResults;
  name: (id: string) => string;
}) {
  const toast = useToast();
  const reports = source.reports;
  return (
    <Menu
      align="end"
      trigger={
        <Button size="md" variant="secondary" data-handle="results:export">
          <Download />
          {t("results.export")}
          <ChevronDown aria-hidden />
        </Button>
      }
      entries={[
        {
          label: t("results.exportCsv"),
          onSelect: () => download("results.csv", toCsv(results, name), "text/csv"),
        },
        {
          label: t("results.exportJson"),
          onSelect: () =>
            download("results.json", JSON.stringify(results, null, 2), "application/json"),
        },
        { kind: "separator" },
        {
          label: t("results.exportReport"),
          icon: <FileText />,
          // Reports are rendered by the server; offline the row stays, saying why it can't run.
          ...(reports === null ? { disabled: { reason: t("results.reportOffline") } } : {}),
          onSelect: () => {
            if (reports === null) return;
            // Opened now, inside the click, so the browser doesn't block it as a pop-up.
            const tab = window.open("", "_blank");
            reports.printable(results).then(
              (html) => {
                // A blocked pop-up still gets the report, as a file to open and print.
                if (tab === null) return download("report.html", html, "text/html");
                tab.opener = null;
                tab.location.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
              },
              (err: unknown) => {
                tab?.close();
                toast({
                  title: t("results.reportFailed"),
                  description: err instanceof Error ? err.message : String(err),
                });
              },
            );
          },
        },
      ]}
    />
  );
}

/** A column header whose (i) explains how intervals and paired differences are computed. */
function CiHeader({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      {label}
      <Tooltip content={<span className="max-w-xs">{t("results.ciNote")}</span>} side="top">
        <Info className="size-3.5 text-faint" aria-label={t("results.ciNote")} tabIndex={0} />
      </Tooltip>
    </span>
  );
}

/** Key for the tinted Δ cells: better at the blue end, worse at the orange end, untinted = noise. */
function HeatLegend() {
  return (
    <span
      className="flex items-center gap-2 text-11 text-muted-foreground"
      data-handle="results:heat-legend"
    >
      <span>{t("results.better")}</span>
      <span
        className="h-2 w-12 rounded-full"
        style={{ background: verdictLegendGradient("better") }}
      />
      <span
        className="h-2 w-12 rounded-full"
        style={{ background: verdictLegendGradient("worse") }}
      />
      <span>{t("results.worse")}</span>
      <span className="text-faint">· {t("results.heat.neutral")}</span>
    </span>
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
  // One Holm family per KPI: the table, KPI strip, heatmap and headline all read these.
  const judged = comparisons(results, kpi);
  const family = judged.find((c) => c.difference.judged)?.difference.judged?.family ?? null;
  const largest = largestJudged(judged);
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const scaleDecimals = intervalDecimals(hi - lo, kpi.decimals);
  return (
    <TableBody>
      <TableRow className="h-8">
        <TableCell colSpan={3} className="px-3 pt-2 pb-1">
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
            {family && (
              <span className="font-normal text-faint" data-handle="results:family">
                · {familyText(family)}
              </span>
            )}
          </span>
        </TableCell>
        <TableCell className="px-3 pt-2 pb-1 align-bottom">
          <span
            className="flex justify-between px-1 font-mono text-11 text-faint tnum"
            data-handle="results:dot-scale"
          >
            <span>{quantity(lo, kpi.unit, scaleDecimals)}</span>
            <span>{quantity(hi, kpi.unit, scaleDecimals)}</span>
          </span>
        </TableCell>
      </TableRow>
      {results.scenarios.map((s, i) => {
        const e = estimate(s.values[kpi.key]);
        const c = i === 0 ? null : (judged[i - 1] ?? null);
        const series = seriesStyle(i);
        const heat = comparisonHeat(c, largest);
        return (
          <TableRow key={s.scenario} className="h-8">
            <TableCell className="px-3 py-1 pl-6 text-muted-foreground">
              <span className="flex items-center gap-2">
                <SeriesSwatch index={i} />
                {name(s.scenario)}
              </span>
            </TableCell>
            <TableCell className="px-3 py-1 text-right font-mono text-12 tnum">
              {fmt(e.mean, intervalDecimals(e.half, kpi.decimals))}
              <span className="text-faint">
                {" "}
                ±{" "}
                {e.half === null
                  ? "—"
                  : quantity(e.half, kpi.unit, intervalDecimals(e.half, kpi.decimals))}
              </span>
            </TableCell>
            <TableCell
              className="px-3 py-1 text-right font-mono text-12 tnum"
              {...(heat ? { style: { backgroundColor: cellTint(heat) } } : {})}
            >
              {c ? (
                <span className={heat ? "text-foreground" : comparisonClass(c)}>
                  {signedInterval(
                    c.difference.mean,
                    c.difference.half,
                    deltaUnit(kpi.unit),
                    kpi.decimals,
                  )}
                  {c.difference.judged && (
                    <span className="ml-1.5 font-sans text-11 text-faint">
                      {levelText(c.difference.judged.level)}
                    </span>
                  )}
                  {c.kind === "verdict" && c.verdict !== "unclear" && (
                    <span className="ml-1.5 font-sans text-11">{t(`results.${c.verdict}`)}</span>
                  )}
                </span>
              ) : (
                <span className="text-faint">{t("results.reference")}</span>
              )}
            </TableCell>
            <TableCell className="px-3 py-1">
              <DotStrip
                values={s.values[kpi.key]}
                lo={lo}
                hi={hi}
                mean={e.mean}
                half={e.half}
                color={series === null ? "var(--text-muted)" : `var(--${series.token})`}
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
  comparison: c,
  className,
}: {
  kpi: KpiDefinition;
  scenario: ScenarioResult;
  /** Judged within the KPI's Holm family; null when `scenario` is the baseline. */
  comparison: Comparison | null;
  className?: string;
}) {
  const e = estimate(scenario.values[kpi.key]);
  return (
    <Stat
      className={cx("px-4 py-3", className)}
      label={kpi.label}
      value={fmt(e.mean, kpi.decimals)}
      unit={kpi.unit}
      detail={
        c ? (
          <span className={comparisonClass(c)}>
            {comparisonText(c, kpi)}
            {c.difference.judged && (
              <span className="block text-faint">{familyText(c.difference.judged.family)}</span>
            )}
          </span>
        ) : (
          t("results.stat.reference", {
            half:
              e.half === null
                ? "—"
                : quantity(e.half, kpi.unit, intervalDecimals(e.half, kpi.decimals)),
          })
        )
      }
    />
  );
}

/** A comparison in words: the interval at the level Holm judged it at, and the verdict. */
function comparisonText(c: Comparison, kpi: KpiDefinition): string {
  const d = c.difference;
  const interval = signedInterval(d.mean, d.half, deltaUnit(kpi.unit), kpi.decimals);
  if (d.judged === null) return t("results.stat.untested", { interval });
  return t(`results.stat.${c.kind === "verdict" ? c.verdict : "difference"}`, {
    interval,
    level: levelText(d.judged.level),
  });
}

/**
 * Text weight only: a verdict reads in full-strength text with its word ("better", "worse"),
 * noise and plain differences stay muted. Hue belongs to the table's diverging tint alone, so
 * one meaning never has two colours on the page.
 */
const comparisonClass = (c: Comparison) =>
  c.kind === "verdict" && c.verdict !== "unclear" ? "text-foreground" : "text-muted-foreground";

/** A short line in the series colour and dash, matching the chart legends. */
function SeriesSwatch({ index }: { index: number }) {
  const s = seriesStyle(index);
  if (s === null) return <span className="w-4 shrink-0" />;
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

/**
 * One scenario's replication values on the KPI's shared scale (labelled once in the KPI's header
 * row), with the mean as a tick and its 95% interval as a bar behind it.
 */
function DotStrip({
  values,
  lo,
  hi,
  mean,
  half,
  color,
}: {
  values: readonly number[];
  lo: number;
  hi: number;
  mean: number;
  /** 95% half-width of the mean; null below two replications. */
  half: number | null;
  color: string;
}) {
  const W = 260;
  const pad = 4;
  const x = (v: number) =>
    pad + ((Math.min(hi, Math.max(lo, v)) - lo) / Math.max(1e-9, hi - lo)) * (W - pad * 2);
  return (
    <svg
      viewBox={`0 0 ${W} 16`}
      className="h-4 w-full"
      role="img"
      aria-label={t("results.dotStrip", { count: values.length })}
    >
      <line x1={pad} x2={W - pad} y1={8} y2={8} stroke="var(--line-strong)" />
      {half !== null && (
        <rect
          data-handle="results:dot-ci"
          x={x(mean - half)}
          width={Math.max(1, x(mean + half) - x(mean - half))}
          y={5}
          height={6}
          rx={1}
          fill="var(--line-strong)"
        />
      )}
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
    <section className={cx("flex flex-col gap-2 surface-card p-4", className)}>
      {/* The key sits under the title, so a long title never shares its row and wraps (R22). */}
      <div className="flex flex-col gap-1.5">
        <h3 className="text-13 font-medium">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/* ---------------- helpers ---------------- */

function toCsv(results: ExperimentResults, name: (id: string) => string): string {
  const slug: Record<KpiDefinition["unit"], string> = {
    "/h": "per_h",
    min: "min",
    entities: "entities",
    "%": "pct",
  };
  const header = results.kpis.map((k) => `${k.key}_${slug[k.unit]}`).join(",");
  const rows = [`scenario,replication,seed,${header}`];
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
