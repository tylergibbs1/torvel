import { HISTORY_STATES, type RunHistory } from "@torvel/contracts";
import { type BlockState, cx, floatingCard, StatusDot } from "@torvel/ui";
import { laneStats } from "../../data/history/run-history.ts";
import { fmt, formatClock, pct } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useTimelineHover } from "./hover-store.ts";
import { HISTORY_UI_STATE } from "./paint.ts";
import { firstAtOrAfter } from "./raster.ts";
import type { Track } from "./tracks.ts";

/** One readout line: a state glyph (or none), a name and a value. */
interface Line {
  readonly state: BlockState | null;
  readonly label: string;
  readonly value: string;
}

/** Share of each UI state over [from, to) of one lane, largest first, merged like the lanes. */
function stateShares(h: Readonly<RunHistory>, block: string, from: number, to: number): Line[] {
  const lane = h.objects[block as keyof typeof h.objects];
  if (!lane) return [];
  const stats = laneStats(lane, h.nowMs, from, to);
  const total = stats.stateMs.reduce((a, b) => a + b, 0);
  if (total <= 0) return [];
  const byState = new Map<BlockState, number>();
  stats.stateMs.forEach((ms, k) => {
    const s = HISTORY_UI_STATE[HISTORY_STATES[k] ?? "idle"];
    byState.set(s, (byState.get(s) ?? 0) + ms);
  });
  const lines = [...byState]
    .filter(([, ms]) => ms > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([s, ms]) => ({
      state: s,
      label: t(`state.${s}`),
      value: byState.size > 1 ? pct(ms / total) : "",
    }));
  const occupancy = stats.occupancyMean;
  return [
    ...lines,
    {
      state: null,
      label: t("timeline.readout.occupancy", { value: fmt(occupancy, 1) }),
      value: "",
    },
  ];
}

/** Machine-wide shares over [from, to): utilization and the bands. */
function machineShare(
  h: Readonly<RunHistory>,
  state: "busy" | "offShift" | "down",
  from: number,
  to: number,
) {
  const k = HISTORY_STATES.indexOf(state);
  let sum = 0;
  let n = 0;
  for (const lane of Object.values(h.objects)) {
    if (lane.kind !== "processor") continue;
    const s = laneStats(lane, h.nowMs, from, to);
    const total = s.stateMs.reduce((a, b) => a + b, 0);
    if (total <= 0) continue;
    sum += (s.stateMs[k] ?? 0) / total;
    n++;
  }
  return n > 0 ? sum / n : null;
}

/** WIP at `ms` (exact: the system lane holds it per segment). */
function wipAt(h: Readonly<RunHistory>, ms: number): number | null {
  const ts = h.system.t;
  let i = firstAtOrAfter(ts, ms);
  if (ts[i] !== ms) i -= 1;
  if (i < 0) return null;
  const merged = h.system.merged.find((m) => m.i === i);
  return merged ? merged.wipMean : (h.system.wip[i] ?? null);
}

/** Completions per hour over [from, to). */
function throughputOver(h: Readonly<RunHistory>, from: number, to: number): number {
  const ts = h.system.t;
  let done = 0;
  for (let i = Math.max(0, firstAtOrAfter(ts, from) - 1); i < ts.length; i++) {
    const start = ts[i] as number;
    if (start >= to) break;
    if (start >= from) done += h.system.completed[i] ?? 0;
  }
  return (done / Math.max(1, to - from)) * 3_600_000;
}

export function readoutLines(
  track: Track,
  h: Readonly<RunHistory>,
  span: readonly [number, number],
  ms: number,
): Line[] {
  const [from, to] = span;
  switch (track.kind) {
    case "state":
      return stateShares(h, track.block, from, to);
    case "kpi": {
      const value =
        track.kpi === "wip"
          ? wipAt(h, ms)
          : track.kpi === "utilization"
            ? machineShare(h, "busy", from, to)
            : throughputOver(h, from, to);
      const shown =
        value === null
          ? t("kpi.empty")
          : track.kpi === "utilization"
            ? pct(value)
            : track.kpi === "wip"
              ? fmt(value, 0)
              : `${fmt(value, 1)} ${t("kpi.perHour")}`;
      return [{ state: null, label: t(`timeline.track.${track.kpi}`), value: shown }];
    }
    case "band": {
      const share = machineShare(h, track.band, from, to);
      return [
        {
          state: track.band,
          label: t(`timeline.track.${track.band}`),
          value: share === null ? t("kpi.empty") : pct(share),
        },
      ];
    }
  }
}

/**
 * The hover readout: the model time under the pointer and what the lane held there, with exact
 * numbers (DESIGN.md: numbers available on hover). Over a zoomed-out lane one pixel spans many
 * changes, so it lists each state's share of that pixel's span rather than one state.
 */
export function Readout({
  history,
  tracks,
  width,
}: {
  history: Readonly<RunHistory>;
  tracks: ReadonlyMap<string, Track>;
  width: number;
}) {
  const hover = useTimelineHover();
  if (hover === null) return null;
  const track = tracks.get(hover.trackId);
  if (!track) return null;
  const recorded = hover.ms < history.nowMs;
  const name =
    track.kind === "state"
      ? track.name
      : t(`timeline.track.${track.kind === "kpi" ? track.kpi : track.band}`);
  const lines = recorded ? readoutLines(track, history, hover.spanMs, hover.ms) : [];
  const flip = hover.x > width - 220;
  return (
    <div
      role="status"
      data-handle="timeline:readout"
      className={cx(
        "pointer-events-none absolute z-10 min-w-36 px-2.5 py-1.5 text-12",
        floatingCard,
      )}
      style={{
        top: hover.y + 14,
        left: flip ? undefined : hover.x + 12,
        right: flip ? width - hover.x + 12 : undefined,
      }}
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="truncate text-fg">{name}</span>
        <span className="font-mono text-11 text-muted-foreground tnum">
          {formatClock(hover.ms / 1000)}
        </span>
      </div>
      {!recorded && <div className="text-faint">{t("timeline.readout.notRecorded")}</div>}
      {lines.map((l) => (
        <div key={l.label} className="flex items-center gap-1.5 text-muted-foreground">
          {l.state ? <StatusDot state={l.state} label={t(`state.${l.state}`)} /> : null}
          <span className="truncate">{l.label}</span>
          {l.value && <span className="ml-auto pl-3 font-mono text-fg tnum">{l.value}</span>}
        </div>
      ))}
    </div>
  );
}
