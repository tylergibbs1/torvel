import { useEffect, useRef } from "react";
import { formatClock } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { keySurface } from "../key-scope.ts";
import { scrubHandlers } from "./scrub.ts";
import { axisTicks } from "./ticks.ts";
import { type TimeWindow, xAt } from "./time-window.ts";
import { onPlayhead, playheadMs } from "./timeline-store.ts";

/**
 * The Timeline's time ruler, drawn in the DOM (labels stay crisp and selectable): labelled major
 * ticks in model time, minor ticks, the warm-up span and the playhead handle. It is also the
 * scrubber, a slider for assistive tech whose keys are the timeline commands (←/→ step between
 * changes, Home goes to the start).
 */
export function TimeAxis({
  window: w,
  width,
  horizonMs,
  warmupMs,
  canSeek,
  disabledReason,
}: {
  window: TimeWindow;
  width: number;
  horizonMs: number;
  warmupMs: number;
  canSeek: boolean;
  disabledReason: string | null;
}) {
  const axis = axisTicks(w, width);
  const handle = useRef<HTMLDivElement>(null);
  const slider = useRef<HTMLDivElement>(null);
  const windowRef = useRef(w);
  windowRef.current = w;
  const widthRef = useRef(width);
  widthRef.current = width;

  useEffect(
    () =>
      onPlayhead((ms) => {
        const el = handle.current;
        const s = slider.current;
        if (!el || !s) return;
        const x = ms === null ? -1 : xAt(windowRef.current, widthRef.current, ms);
        const shown = ms !== null && x >= 0 && x <= widthRef.current;
        el.style.transform = `translateX(${x}px)`;
        el.style.visibility = shown ? "visible" : "hidden";
        const now = ms === null ? 0 : ms / 1000;
        s.setAttribute("aria-valuenow", String(Math.round(now)));
        s.setAttribute(
          "aria-valuetext",
          t("timeline.ruler.value", {
            time: formatClock(now),
            horizon: formatClock(horizonMs / 1000),
          }),
        );
      }),
    [horizonMs],
  );

  const warmupEnd = Math.min(xAt(w, width, warmupMs), width);
  const handlers = scrubHandlers(() => windowRef.current, canSeek);
  return (
    <div
      ref={slider}
      role="slider"
      tabIndex={0}
      aria-label={t("timeline.ruler")}
      aria-valuenow={Math.round((playheadMs() ?? 0) / 1000)}
      aria-valuemin={0}
      aria-valuemax={Math.round(horizonMs / 1000)}
      aria-disabled={!canSeek || undefined}
      {...(disabledReason ? { title: disabledReason } : {})}
      {...keySurface}
      data-handle="timeline:axis"
      className={`relative h-full min-w-0 flex-1 overflow-hidden select-none ${canSeek ? "cursor-ew-resize" : ""}`}
      {...handlers}
    >
      {warmupMs > 0 && warmupEnd > 0 && (
        <div
          className="absolute inset-y-0 left-0 hatch hairline-r"
          style={{ width: warmupEnd }}
          data-handle="timeline:warmup"
        >
          {warmupEnd > 56 && (
            <span className="absolute bottom-0.5 left-1 text-11 text-faint">
              {t("timeline.warmup")}
            </span>
          )}
        </div>
      )}
      {axis.minor.map((ms) => (
        <span
          key={`m${ms}`}
          aria-hidden
          className="absolute bottom-0 h-1 w-px bg-line"
          style={{ left: xAt(w, width, ms) }}
        />
      ))}
      {axis.major.map((tick) => (
        <span
          key={tick.ms}
          aria-hidden
          className="absolute inset-y-0 flex items-start"
          style={{ left: xAt(w, width, tick.ms) }}
        >
          <span className="h-full w-px bg-line-strong" />
          <span className="pt-0.5 pl-1 font-mono text-11 text-muted-foreground tnum">
            {tick.label}
          </span>
        </span>
      ))}
      <div
        ref={handle}
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-0 w-0"
        style={{ visibility: "hidden" }}
      >
        <span className="absolute bottom-0 -left-1 size-2 rotate-45 rounded-meter bg-fg" />
      </div>
    </div>
  );
}
