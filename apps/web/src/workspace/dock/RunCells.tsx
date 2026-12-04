import { cx, Sparkline, STATE_LABEL, Stat, StatusDot } from "@torvel/ui";
import { type ReactNode, useEffect } from "react";
import type { BlockLive } from "../../data/types.ts";
import { fmt, pct } from "../../lib/format.ts";
import { timings } from "../../lib/timings.ts";
import { t } from "../../locales/t.ts";
import { type TrendKpi, useKpiTrend } from "../../state/kpi-history.ts";
import { useDoc } from "../../state/model-store.ts";
import { useBlockLive, useKpi, useRun } from "../../state/run-store.ts";
import {
  BAR_STATES,
  type BarState,
  SERVICE_ROW,
  stateBarLayout,
  stateShares,
} from "./state-bar.ts";

export function RunCells() {
  const live = useRun((s) => s.slow !== null);
  // Before the first run there is nothing to read: one line instead of four empty cells.
  if (!live)
    return (
      <p className="flex h-full items-center px-4 text-13 text-muted-foreground">
        {t("kpi.idleLine")}
      </p>
    );
  return <LiveCells />;
}

function LiveCells() {
  const doc = useDoc();
  const finished = useRun((s) => s.slow?.status === "completed");
  useEffect(() => {
    if (finished) timings.endAfterPaint("runResults");
  }, [finished]);
  const processors = doc.order.flatMap((id) => {
    const b = doc.blocks[id];
    return b?.kind === "processor" ? [b] : [];
  });

  return (
    // Reflows on the dock's own width (the TabPanel is an @container): 2×2 KPIs when narrow, one
    // row of four from 42rem, and Service states joins that row as a fifth column from 56rem.
    <div className="grid h-full grid-cols-2 @2xl:grid-cols-4 @4xl:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.4fr)]">
      <Cell trend="throughputPerHour" label={t("kpi.throughput")}>
        <ThroughputStat />
      </Cell>
      <Cell trend="wip" label={t("kpi.wip")}>
        <WipStat />
      </Cell>
      <Cell trend="meanCycleTimeMin" label={t("kpi.cycle")}>
        <CycleStat />
      </Cell>
      <Cell trend="utilization" label={t("kpi.utilization")}>
        <UtilizationStat />
      </Cell>
      <div className="col-span-full flex min-w-0 flex-col gap-2 px-4 py-2.5 hairline-t @4xl:col-span-1 @4xl:py-3 @4xl:shadow-none">
        <div className="flex items-center justify-between text-12">
          <span className="text-muted-foreground">{t("kpi.serviceStates")}</span>
          <EventCount />
        </div>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(56),1fr))] gap-x-6 gap-y-1.5 @4xl:grid-cols-1">
          {processors.map((b) => (
            <ProcessorRow key={b.id} id={b.id} name={b.name} />
          ))}
        </ul>
      </div>
    </div>
  );
}

/* Each readout selects only the numbers it shows, so a run tick re-renders just the cells
   whose numbers changed. */

function ThroughputStat() {
  const value = useKpi("throughputPerHour");
  const completed = useKpi("completed") ?? 0;
  const idle = value === undefined;
  return (
    <Stat
      label={<Titled text={t("kpi.throughput")} />}
      value={idle ? t("kpi.empty") : fmt(value, 1)}
      unit={t("kpi.perHour")}
      detail={<Titled text={idle ? t("kpi.pressRun") : t("kpi.completed", { n: completed })} />}
    />
  );
}

function WipStat() {
  const value = useKpi("wip");
  const arrived = useKpi("arrived") ?? 0;
  const idle = value === undefined;
  return (
    <Stat
      label={<Titled text={t("kpi.wip")} />}
      value={idle ? t("kpi.empty") : fmt(value, 0)}
      unit={t("kpi.entities")}
      detail={<Titled text={idle ? t("kpi.wipHint") : t("kpi.arrived", { n: arrived })} />}
    />
  );
}

function CycleStat() {
  const value = useKpi("meanCycleTimeMin");
  const idle = useRun((s) => s.slow === null);
  return (
    <Stat
      label={<Titled text={t("kpi.cycle")} />}
      value={value == null ? t("kpi.empty") : fmt(value, 1)}
      // A dash is not a number of minutes: the unit comes with the first value.
      {...(value == null ? {} : { unit: t("kpi.min") })}
      detail={
        <Titled
          text={
            idle
              ? t("kpi.cycleHint")
              : value == null
                ? t("kpi.noneCompleted")
                : t("kpi.completedOnly")
          }
        />
      }
    />
  );
}

function UtilizationStat() {
  const value = useKpi("utilization");
  return (
    <Stat
      label={<Titled text={t("kpi.utilization")} />}
      value={value === undefined ? t("kpi.empty") : fmt(value * 100, 1)}
      unit={t("kpi.percent")}
      detail={<Titled text={t("kpi.utilizationHint")} />}
    />
  );
}

function EventCount() {
  const events = useRun((s) => s.slow?.events);
  return (
    <span className="font-mono text-11 text-faint tnum">
      {events === undefined ? t("kpi.notRunning") : t("kpi.events", { count: events })}
    </span>
  );
}

/** Each drawn state's share of the block's time, per mille, as one key: re-renders only on change. */
const sharesKey = (b: BlockLive) => {
  const shares = stateShares(b.stateTime);
  return BAR_STATES.map((s) => Math.round(shares[s] * 1000)).join(",");
};

function ProcessorRow({ id, name }: { id: string; name: string }) {
  const state = useBlockLive(id, (b) => b.state);
  const key = useBlockLive(id, sharesKey);
  const busyPct = useBlockLive(id, (b) => pct(stateShares(b.stateTime).busy));
  return (
    // Sized by SERVICE_ROW (state-bar.ts), whose test checks it fits the dock's column.
    <li className="grid grid-cols-[minmax(--spacing(14),1fr)_--spacing(16)_--spacing(10)] items-center gap-2">
      <span className="flex min-w-0 items-center gap-1.5 text-12">
        <StatusDot state={state ?? "idle"} />
        <span className="truncate" title={name}>
          {name}
        </span>
      </span>
      <StateBar shares={key === undefined ? null : parseShares(key)} />
      <span className="text-end font-mono text-11 text-muted-foreground tnum">
        {busyPct ?? t("kpi.empty")}
      </span>
    </li>
  );
}

const parseShares = (key: string): Record<BarState, number> => {
  const [busy = 0, blocked = 0, starved = 0, down = 0] = key
    .split(",")
    .map((n) => Number(n) / 1000);
  return { busy, blocked, starved, down };
};

/** Stat truncates its label and detail lines; the title keeps the full text reachable. */
function Titled({ text }: { text: string }) {
  return <span title={text}>{text}</span>;
}

/** A KPI cell: the Stat, then its trend over model time. */
function Cell({ children, trend, label }: { children: ReactNode; trend: TrendKpi; label: string }) {
  const values = useKpiTrend(trend);
  return (
    <div className="flex min-w-0 flex-col gap-1.5 px-4 py-2.5 edge-r @4xl:py-3">
      {children}
      <Sparkline values={values} label={t("kpi.trend", { kpi: label })} className="h-5 w-full" />
    </div>
  );
}

const COLOR: Record<BarState, string> = {
  busy: "bg-busy",
  blocked: "bg-blocked",
  starved: "bg-starved",
  down: "bg-down",
};

/**
 * Stacked state-time bar: one gapless bar with whole-pixel segments, so every state with time
 * shows at any width. The breakdown is also its accessible name, so colour never carries it alone.
 */
function StateBar({ shares }: { shares: Record<BarState, number> | null }) {
  const segments = shares === null ? [] : stateBarLayout(shares, SERVICE_ROW.barPx);
  const label =
    shares === null
      ? t("kpi.stateBreakdown")
      : `${t("kpi.stateBreakdown")}: ${BAR_STATES.map((s) => `${STATE_LABEL[s]} ${pct(shares[s])}`).join(", ")}`;
  return (
    <div
      className="relative h-2 overflow-hidden rounded-meter bg-surface-3"
      role="img"
      aria-label={label}
      title={label}
      data-handle="dock:state-bar"
    >
      {segments.map((seg) => (
        <span
          key={seg.state}
          data-state={seg.state}
          className={cx("absolute inset-y-0", COLOR[seg.state])}
          style={{ left: seg.x, width: seg.width }}
        />
      ))}
    </div>
  );
}
