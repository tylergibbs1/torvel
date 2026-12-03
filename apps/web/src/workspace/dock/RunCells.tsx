import { cx, Stat, StatusDot } from "@unbuilt/ui";
import type { ReactNode } from "react";
import type { BlockLive } from "../../data/types.ts";
import { fmt, pct } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useDoc } from "../../state/model-store.ts";
import { useBlockLive, useKpi, useRun } from "../../state/run-store.ts";

export function RunCells() {
  const doc = useDoc();
  const processors = doc.order.flatMap((id) => {
    const b = doc.blocks[id];
    return b?.kind === "processor" ? [b] : [];
  });

  return (
    // Reflows on the dock's own width (the TabPanel is an @container): 2×2 KPIs when narrow, one
    // row of four from 42rem, and Service states joins that row as a fifth column from 56rem.
    <div className="grid h-full grid-cols-2 @2xl:grid-cols-4 @4xl:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.4fr)]">
      <Cell>
        <ThroughputStat />
      </Cell>
      <Cell>
        <WipStat />
      </Cell>
      <Cell>
        <CycleStat />
      </Cell>
      <Cell>
        <UtilizationStat />
      </Cell>
      <div className="col-span-full flex min-w-0 flex-col gap-2 px-4 py-2.5 hairline-t @4xl:col-span-1 @4xl:py-3 @4xl:shadow-none">
        <div className="flex items-center justify-between text-12">
          <span className="text-muted-foreground">{t("kpi.serviceStates")}</span>
          <EventCount />
        </div>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(56),1fr))] gap-x-6 gap-y-2 @4xl:grid-cols-1">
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
      unit={t("kpi.min")}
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
      {events === undefined ? t("kpi.notRunning") : t("kpi.events", { n: fmt(events, 0) })}
    </span>
  );
}

const TICKS = 40;

/** Ticks of the state bar that `state` fills, rounded so small changes do not re-render. */
const ticksOf = (b: BlockLive, state: (typeof ORDER)[number]) => {
  const total = Object.values(b.stateTime).reduce((s, v) => s + v, 0);
  return total > 0 ? Math.round((b.stateTime[state] / total) * TICKS) : 0;
};

function ProcessorRow({ id, name }: { id: string; name: string }) {
  const state = useBlockLive(id, (b) => b.state);
  const busy = useBlockLive(id, (b) => ticksOf(b, "busy"));
  const blocked = useBlockLive(id, (b) => ticksOf(b, "blocked"));
  const starved = useBlockLive(id, (b) => ticksOf(b, "starved"));
  const down = useBlockLive(id, (b) => ticksOf(b, "down"));
  const busyPct = useBlockLive(id, (b) => {
    const total = Object.values(b.stateTime).reduce((s, v) => s + v, 0);
    return total > 0 ? pct(b.stateTime.busy / total) : pct(0);
  });
  return (
    <li className="grid grid-cols-[--spacing(24)_1fr_--spacing(11)] items-center gap-3">
      <span className="flex min-w-0 items-center gap-1.5 text-12">
        <StatusDot state={state ?? "idle"} />
        <span className="truncate" title={name}>
          {name}
        </span>
      </span>
      <StateBar
        ticks={
          state === undefined
            ? null
            : { busy: busy ?? 0, blocked: blocked ?? 0, starved: starved ?? 0, down: down ?? 0 }
        }
      />
      <span className="text-end font-mono text-11 text-muted-foreground tnum">
        {busyPct ?? t("kpi.empty")}
      </span>
    </li>
  );
}

/** Stat truncates its label and detail lines; the title keeps the full text reachable. */
function Titled({ text }: { text: string }) {
  return <span title={text}>{text}</span>;
}

function Cell({ children }: { children: ReactNode }) {
  return <div className="min-w-0 px-4 py-2.5 edge-r @4xl:py-3">{children}</div>;
}

const ORDER = ["busy", "blocked", "starved", "down"] as const;
const COLOR: Record<(typeof ORDER)[number], string> = {
  busy: "bg-busy",
  blocked: "bg-blocked",
  starved: "bg-starved",
  down: "bg-down",
};

/** Stacked state-time bar drawn as 40 ticks, matching the instrument meter style. */
function StateBar({ ticks }: { ticks: Record<(typeof ORDER)[number], number> | null }) {
  const fills: string[] = [];
  if (ticks) {
    let acc = 0;
    for (const s of ORDER) {
      acc += ticks[s];
      while (fills.length < Math.min(TICKS, acc)) fills.push(COLOR[s]);
    }
  }
  return (
    <div className="flex h-2 gap-0.5" role="img" aria-label={t("kpi.stateBreakdown")}>
      {Array.from({ length: TICKS }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: positional ticks
        <span key={i} className={cx("flex-1 rounded-meter", fills[i] ?? "bg-surface-3")} />
      ))}
    </div>
  );
}
