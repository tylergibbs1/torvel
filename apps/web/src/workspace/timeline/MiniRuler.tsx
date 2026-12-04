import { cx } from "@torvel/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatClock } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useRunHistory } from "../../state/kpi-history.ts";
import { keySurface } from "../key-scope.ts";
import { scrubHandlers } from "./scrub.ts";
import { axisTicks } from "./ticks.ts";
import { MIN_SPAN_MS, type TimeWindow } from "./time-window.ts";
import { currentRun, onPlayhead, playheadMs } from "./timeline-store.ts";

/**
 * The collapsed run strip's mini ruler: the whole run from 0 to the horizon, the part recorded
 * so far, warm-up, hour ticks and the playhead. Press or drag anywhere to seek (a seek back
 * replays the run deterministically); with focus on it, the timeline keys work (←/→, J/K/L,
 * Space). Fits the 32 px strip.
 */
export function MiniRuler({ canSeek, reason }: { canSeek: boolean; reason: string | null }) {
  const { history } = useRunHistory();
  const horizonMs = history?.horizonMs ?? currentRun()?.horizonMs ?? MIN_SPAN_MS;
  const nowMs = history?.nowMs ?? 0;
  const warmupMs = history?.warmupMs ?? 0;
  const whole: TimeWindow = { fromMs: 0, toMs: horizonMs };
  const ref = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(
    () =>
      onPlayhead((ms) => {
        const el = head.current;
        const slider = ref.current;
        if (!el || !slider) return;
        const share = ms === null ? 0 : Math.min(1, Math.max(0, ms / horizonMs));
        el.style.left = `${share * 100}%`;
        const s = (ms ?? 0) / 1000;
        slider.setAttribute("aria-valuenow", String(Math.round(s)));
        slider.setAttribute(
          "aria-valuetext",
          t("timeline.ruler.value", {
            time: formatClock(s),
            horizon: formatClock(horizonMs / 1000),
          }),
        );
      }),
    [horizonMs],
  );

  const pct = (ms: number) => `${Math.min(100, Math.max(0, (ms / horizonMs) * 100))}%`;
  const ticks = width > 0 ? axisTicks(whole, width).major : [];
  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={0}
      aria-label={t("timeline.ruler")}
      aria-valuenow={Math.round((playheadMs() ?? 0) / 1000)}
      aria-valuemin={0}
      aria-valuemax={Math.round(horizonMs / 1000)}
      aria-disabled={!canSeek || undefined}
      {...(reason ? { title: reason } : {})}
      {...keySurface}
      data-handle="dock:strip:ruler"
      className={cx(
        "relative h-5 min-w-16 flex-1 rounded-control select-none touch-none",
        canSeek && "cursor-ew-resize",
      )}
      {...scrubHandlers(() => whole, canSeek)}
    >
      <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-meter bg-surface-3" />
      {warmupMs > 0 && (
        <span
          className="absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-meter hatch"
          style={{ width: pct(warmupMs) }}
        />
      )}
      <span
        className="absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-meter bg-muted-foreground"
        style={{ width: pct(nowMs) }}
        data-handle="dock:strip:recorded"
      />
      {ticks.map((tick) => (
        <span
          key={tick.ms}
          aria-hidden
          className="absolute bottom-0 h-1 w-px bg-line-strong"
          style={{ left: pct(tick.ms) }}
        />
      ))}
      <span
        ref={head}
        aria-hidden
        className="pointer-events-none absolute inset-y-0.5 w-0.5 -translate-x-1/2 rounded-meter bg-fg"
        style={{ left: 0 }}
      />
    </div>
  );
}
