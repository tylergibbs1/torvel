import {
  Badge,
  cx,
  Icon,
  type NiceScale,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
} from "@torvel/ui";
import { type ExperimentResults, goalOf, type KpiDefinition } from "../../data/types.ts";
import { fmt } from "../../lib/format.ts";
import { deltaUnit, quantity, signedInterval } from "../../lib/quantity.ts";
import type { Comparison } from "../../lib/stats.ts";
import { t } from "../../locales/t.ts";
import { verdictSwatch } from "./heat.ts";
import { type Call, callOf, callText, type KpiRow, kpiRows } from "./reading.ts";
import { kpiDecimals, kpiScale } from "./scale.ts";

/**
 * One KPI's comparison as a card: its name and goal, then a row per scenario with an interval
 * chart on the KPI's own scale, its mean and its change from the baseline. Every KPI uses this
 * card; the lead (the objective) differs only in type size and row height. Column widths are
 * fixed so the cards line up under each other.
 */
export function KpiCard({
  results,
  kpi,
  lead = false,
}: {
  results: ExperimentResults;
  kpi: KpiDefinition;
  /** The objective's card: larger type and taller rows. */
  lead?: boolean;
}) {
  const compared = results.scenarios.length > 1;
  const rows = kpiRows(results, kpi);
  const scale = kpiScale(rows, kpi);
  const decimals = kpiDecimals(rows, kpi);
  const goal = goalOf(kpi);
  const head = "h-8 text-12 font-normal text-muted-foreground";
  return (
    <section
      className="@container flex flex-col overflow-hidden surface-card"
      aria-label={kpi.label}
      data-handle={`results:kpi:${kpi.key}`}
      data-lead={lead || undefined}
    >
      <header className="flex items-baseline justify-between gap-3 px-4 pt-3 pb-1">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <h3 className={cx("font-medium", lead ? "text-15" : "text-13")}>{kpi.label}</h3>
          <Tooltip content={<span className="max-w-xs">{kpi.definition}</span>} side="right">
            <Icon
              name="info"
              className="self-center text-faint"
              label={kpi.definition}
              tabIndex={0}
            />
          </Tooltip>
        </span>
        <span className="shrink-0 text-12 text-faint" data-handle="results:goal">
          {goal === null
            ? t("results.goalNone")
            : goal === "maximize"
              ? t("results.higherBetter")
              : t("results.lowerBetter")}
        </span>
      </header>
      <Table className="table-fixed">
        <colgroup>
          <col className="w-52 @5xl:w-72" />
          <col />
          <col className="w-32" />
          {compared && <col className="w-76" />}
        </colgroup>
        <TableHeader>
          <TableRow className="h-8 hover:bg-transparent">
            <TableHead className={cx(head, "px-4")}>{t("results.colScenario")}</TableHead>
            <TableHead className={cx(head, "px-4")}>
              <Ticks scale={scale} />
            </TableHead>
            <TableHead className={cx(head, "px-3 text-right")}>
              {t("results.colMeanShort")}
            </TableHead>
            {compared && (
              <TableHead className={cx(head, "pr-4 pl-3 text-right")}>
                {t("results.colChange")}
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => (
            <ScenarioRow
              key={r.scenario.scenario}
              kpi={kpi}
              row={r}
              baseline={compared ? (rows[0]?.mean ?? null) : null}
              scale={scale}
              decimals={decimals}
              lead={lead}
              compared={compared}
              isBaseline={i === 0}
            />
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

function ScenarioRow({
  kpi,
  row: r,
  baseline,
  scale,
  decimals,
  lead,
  compared,
  isBaseline,
}: {
  kpi: KpiDefinition;
  row: KpiRow;
  baseline: number | null;
  scale: NiceScale;
  decimals: number;
  lead: boolean;
  compared: boolean;
  isBaseline: boolean;
}) {
  const call = r.change ? callOf(r.change) : null;
  const number = cx("font-mono tnum", lead ? "text-13" : "text-12");
  return (
    <TableRow className={cx("hover:bg-hover", lead ? "h-10" : "h-8")}>
      <TableCell className="max-w-0 px-4 py-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-13" title={r.scenario.name}>
            {r.scenario.name}
          </span>
          {r.scenario.feasibility === "infeasible" && (
            <Badge tone="warning" className="shrink-0">
              {t("results.infeasible")}
            </Badge>
          )}
        </span>
      </TableCell>
      <TableCell className="px-4 py-1">
        <IntervalMark
          mean={r.mean}
          half={r.half}
          baseline={baseline}
          scale={scale}
          colour={markColour(isBaseline, call)}
          label={t("results.means.interval", {
            name: r.scenario.name,
            mean: quantity(r.mean, kpi.unit, decimals),
            half: r.half === null ? "—" : quantity(r.half, kpi.unit, decimals),
          })}
        />
      </TableCell>
      <TableCell className={cx("px-3 py-1 text-right", number)}>
        {quantity(r.mean, kpi.unit, decimals)}
      </TableCell>
      {compared && (
        <TableCell className="py-1 pr-4 pl-3 text-right">
          <span className="inline-flex items-baseline justify-end gap-3">
            {r.change && <span className={number}>{changeText(r.change, kpi, decimals)}</span>}
            <span className="w-32 text-left">
              {call ? (
                <CallMark call={call} />
              ) : isBaseline && r.scenario.name !== t("results.baselineTag") ? (
                <span className="text-12 text-faint">{t("results.baselineTag")}</span>
              ) : null}
            </span>
          </span>
        </TableCell>
      )}
    </TableRow>
  );
}

const changeText = (c: Comparison, kpi: KpiDefinition, decimals: number) =>
  signedInterval(c.difference.mean, c.difference.half, deltaUnit(kpi.unit), decimals);

/**
 * One colour per meaning: a better or worse change wears the diverging ramp's end (blue or
 * orange, apart for every colour-vision type) on both its mark and its call; the baseline and
 * every change with no side stay neutral.
 */
function markColour(isBaseline: boolean, call: Call | null): string {
  if (call === "better" || call === "worse") return verdictSwatch(call);
  return isBaseline ? "var(--text-faint)" : "var(--text-muted)";
}

/** The call in words, with the same swatch its mark wears when it is better or worse. */
function CallMark({ call }: { call: Call }) {
  const side = call === "better" || call === "worse" ? call : null;
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 text-12",
        side ? "text-foreground" : "text-muted-foreground",
      )}
      data-handle="results:call"
      data-call={call}
    >
      {side && (
        <span
          className="size-2 shrink-0 rounded-full"
          style={{ background: verdictSwatch(side) }}
        />
      )}
      {callText(call)}
    </span>
  );
}

/** Position on the scale, as a share of the plot's width. */
const at = (scale: NiceScale, v: number) =>
  Math.min(1, Math.max(0, (v - scale.lo) / (scale.hi - scale.lo || 1))) * 100;

/**
 * The KPI's ticks, each over its own gridline: the first flush left, the last flush right. The
 * unit is on every mean beside them, so the ticks stay bare numbers.
 */
function Ticks({ scale }: { scale: NiceScale }) {
  const last = scale.ticks.length - 1;
  return (
    <span
      className="relative block h-4 font-mono text-11 text-faint tnum"
      data-handle="results:scale"
    >
      {scale.ticks.map((v, i) => (
        <span
          key={v}
          className={cx(
            "absolute top-0 whitespace-nowrap",
            i === 0 ? "" : i === last ? "-translate-x-full" : "-translate-x-1/2",
          )}
          style={{ left: `${at(scale, v)}%` }}
        >
          {fmt(v, scale.decimals)}
        </span>
      ))}
    </span>
  );
}

/**
 * One scenario's mean (a ringed dot) and 95% interval (a capped line) on its KPI's scale, over
 * the scale's gridlines and the baseline's mean as a dashed rule. The caps stand taller than the
 * dot, so even an interval narrower than the dot shows. Drawn in percentages, so the marks keep
 * their shape at any column width.
 */
function IntervalMark({
  mean,
  half,
  baseline,
  scale,
  colour,
  label,
}: {
  mean: number;
  half: number | null;
  /** The baseline's mean, drawn as a rule on every row; null when nothing is compared. */
  baseline: number | null;
  scale: NiceScale;
  colour: string;
  /** The row's numbers in words: its accessible name and its hover tooltip. */
  label: string;
}) {
  if (!Number.isFinite(mean)) return null;
  const x = (v: number) => `${at(scale, v).toFixed(2)}%`;
  return (
    <Tooltip content={label} side="top">
      <svg className="block h-5 w-full overflow-visible" role="img" aria-label={label}>
        {scale.ticks.map((v) => (
          <line key={v} x1={x(v)} x2={x(v)} y1={0} y2="100%" stroke="var(--line)" />
        ))}
        {baseline !== null && Number.isFinite(baseline) && (
          <line
            x1={x(baseline)}
            x2={x(baseline)}
            y1={0}
            y2="100%"
            stroke="var(--line-control)"
            strokeDasharray="2 2"
          />
        )}
        {half !== null && (
          <g stroke={colour} strokeWidth={1.5} data-handle="results:interval">
            <line x1={x(mean - half)} x2={x(mean + half)} y1="50%" y2="50%" />
            <line x1={x(mean - half)} x2={x(mean - half)} y1={3} y2={17} />
            <line x1={x(mean + half)} x2={x(mean + half)} y1={3} y2={17} />
          </g>
        )}
        <circle
          cx={x(mean)}
          cy="50%"
          r={3.5}
          fill={colour}
          stroke="var(--surface-1)"
          strokeWidth={1.5}
        />
      </svg>
    </Tooltip>
  );
}
