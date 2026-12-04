import type { RunHistory } from "@torvel/contracts";
import { Button, cx, Icon, StateLegend } from "@torvel/ui";
import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { formatClock } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useServerConnection } from "../../state/connection-store.ts";
import { useRunHistory } from "../../state/kpi-history.ts";
import { useDoc } from "../../state/model-store.ts";
import { type RunPhase, useRunPhase } from "../../state/run-phase.ts";
import { useRun } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { CommandIconButton } from "../CommandButton.tsx";
import { wheelIntent } from "../canvas/wheel.ts";
import { type CommandSpec, findCommand, useCommands } from "../commands.tsx";
import { keySurface } from "../key-scope.ts";
import { Bone } from "../skeletons.tsx";
import { setHover } from "./hover-store.ts";
import { Readout } from "./Readout.tsx";
import { TimelineRenderer } from "./renderer.ts";
import { TimeAxis } from "./TimeAxis.tsx";
import { TrackLabels } from "./TrackLabels.tsx";
import { msAt, scaleOf, type TimeWindow, windowOf } from "./time-window.ts";
import {
  followLive,
  isFollowing,
  keepFollowing,
  onPlayhead,
  panByMs,
  useTimeline,
  zoomBy,
} from "./timeline-store.ts";
import { layoutTracks, TRACK_HEIGHT, type Track, trackAt, tracksFor } from "./tracks.ts";

/** The states a run records (setup is not an engine state), in StatusDot order. */
const LEGEND_STATES = ["busy", "idle", "blocked", "starved", "down", "offShift"] as const;

/**
 * The Timeline dock tab: Perfetto-style tracks over model time. KPI areas and shift/downtime
 * bands on top, one state lane per block below, a time ruler that scrubs, the playhead the
 * canvases share, hover readouts and Live follow. Every state of a run has its own treatment:
 * no run, starting, live, paused, finished, stopped and failed.
 */
export function Timeline() {
  const phase = useRunPhase();
  const { history, version } = useRunHistory();
  if (phase.kind === "idle") return <TimelineEmpty />;
  if (history === null) {
    if (phase.kind === "failed" || phase.kind === "stopped") return <TimelineEmpty phase={phase} />;
    return <TimelineSkeleton />;
  }
  return <TimelineBody phase={phase} history={history} version={version} />;
}

function TimelineEmpty({ phase }: { phase?: RunPhase }) {
  const commands = useCommands();
  const run = findCommand(commands, "run.toggle");
  const reason =
    phase?.kind === "failed"
      ? t("timeline.failedReason")
      : phase?.kind === "stopped"
        ? t("timeline.stoppedReason")
        : t("timeline.empty.body");
  return (
    <div
      className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center"
      data-handle="timeline:empty"
    >
      <Icon name="timeline" size={20} className="text-faint" />
      <p className="text-13 text-fg">{t("timeline.empty.title")}</p>
      <p className="max-w-md text-12 text-muted-foreground">{reason}</p>
      <Button
        size="sm"
        variant="secondary"
        data-handle="timeline:run"
        aria-disabled={!run.enabled.ok || undefined}
        {...(run.enabled.ok ? {} : { title: run.enabled.reason })}
        onClick={() => {
          if (run.enabled.ok) run.run();
        }}
      >
        {t("cmd.run.toggle")}
      </Button>
    </div>
  );
}

/** Starting: the same header, axis and label column as a live run, without data yet. */
function TimelineSkeleton() {
  return (
    <div
      className="flex h-full min-h-0 flex-col"
      role="status"
      aria-busy="true"
      aria-label={t("timeline.starting")}
      data-handle="timeline:loading"
    >
      {/* The header's transport and zoom buttons, as TimelineHeader lays them out. */}
      <div className="flex h-8 shrink-0 items-center gap-1 pr-1.5 pl-1 hairline-b">
        <Bone className="size-6" />
        <Bone className="size-6" />
        <Bone className="size-6" />
        <span className="mx-1 h-4 w-px shrink-0" />
        <Bone className="size-6" />
        <Bone className="size-6" />
        <Bone className="size-6" />
      </div>
      <div className="flex h-6 shrink-0 hairline-b">
        <div className="w-40 shrink-0 hairline-r" />
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div className="flex h-full">
          <div className="w-40 shrink-0 space-y-2 p-2 hairline-r">
            <Bone className="h-4 w-24" />
            <Bone className="h-4 w-20" />
            <Bone className="h-4 w-28" />
          </div>
        </div>
      </div>
    </div>
  );
}

function useSize<T extends HTMLElement>(): [RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

/** A pinch with two touch pointers: the distance between them, and where their middle is. */
type Pointers = Map<number, { x: number; y: number }>;
const spread = (p: Pointers) => {
  const [a, b] = [...p.values()];
  if (!a || !b) return null;
  return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2 };
};

function TimelineBody({
  phase,
  history,
  version,
}: {
  phase: RunPhase;
  history: Readonly<RunHistory>;
  version: number;
}) {
  const doc = useDoc();
  const selection = useUi((s) => s.selection);
  const themeName = useUi((s) => s.theme);
  const view = useTimeline((s) => s.view);
  const connection = useServerConnection();
  const status = useRun((s) => s.slow?.status ?? null);
  const commands = useCommands();
  const seekable =
    (status === "running" || status === "paused" || status === "completed") &&
    connection !== "offline";
  const seekReason = findCommand(commands, "timeline.stepForward").enabled;

  const blocks = useMemo(
    () => doc.order.map((id) => ({ id, name: doc.blocks[id]?.name ?? id })),
    [doc],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: the buffer mutates `history` in place; `version` marks each change.
  const tracks = useMemo(() => tracksFor(blocks, history), [blocks, history, version]);
  const layout = useMemo(() => layoutTracks(tracks), [tracks]);
  const byId = useMemo(() => new Map<string, Track>(tracks.map((tr) => [tr.id, tr])), [tracks]);
  const run = { horizonMs: history.horizonMs, nowMs: history.nowMs };
  const w = windowOf(view, run);
  const bandsEmpty = useBandsEmpty(history, version);

  const [scroller, scrollSize] = useSize<HTMLDivElement>();
  const [column, columnSize] = useSize<HTMLDivElement>();
  const lanesCanvas = useRef<HTMLCanvasElement>(null);
  const overlayCanvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<TimelineRenderer | null>(null);
  const hoverTrack = useRef<string | null>(null);
  const hoverMs = useRef<number | null>(null);
  const playhead = useRef<number | null>(null);
  const winRef = useRef<TimeWindow>(w);
  winRef.current = w;
  const viewportH = Math.min(scrollSize.h, layout.height);

  useLayoutEffect(() => {
    const a = lanesCanvas.current;
    const b = overlayCanvas.current;
    if (!a || !b) return;
    const r = new TimelineRenderer(a, b);
    renderer.current = r;
    // The performance budget is measured from outside (scripts): expose the last draw timings.
    a.dataset.renderer = "";
    (a as HTMLCanvasElement & { timeline?: TimelineRenderer }).timeline = r;
    return () => r.dispose();
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-read token colours when the theme changes.
  useEffect(() => renderer.current?.retheme(), [themeName]);

  useLayoutEffect(() => {
    renderer.current?.resize(columnSize.w, viewportH, window.devicePixelRatio || 1);
  }, [columnSize.w, viewportH]);

  const selected = useMemo(() => new Set(selection), [selection]);
  const pushLanes = useCallback(() => {
    renderer.current?.setLanes({
      history,
      version,
      layout,
      window: winRef.current,
      selected,
      hoverTrack: hoverTrack.current,
    });
  }, [history, version, layout, selected]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the window is read from winRef; its bounds are the dependency.
  useEffect(pushLanes, [pushLanes, w.fromMs, w.toMs]);

  // The playhead: every drawn frame and every scrub step. Live follow slides the window with it.
  useEffect(
    () =>
      onPlayhead((ms) => {
        playhead.current = ms;
        if (ms !== null && useRun.getState().slow?.status === "running") keepFollowing(ms);
        renderer.current?.setOverlay({ playheadMs: ms, hoverMs: hoverMs.current });
      }),
    [],
  );

  // Selecting a block elsewhere (canvas, tree) scrolls its lane into view.
  useEffect(() => {
    const el = scroller.current;
    const id = selection[0];
    if (!el || id === undefined) return;
    const placed = layout.tracks.find((p) => p.track.kind === "state" && p.track.block === id);
    if (!placed) return;
    if (placed.top < el.scrollTop || placed.top + placed.height > el.scrollTop + el.clientHeight)
      el.scrollTo({ top: Math.max(0, placed.top - TRACK_HEIGHT.kpi) });
  }, [selection, layout, scroller]);

  /* ---------- pointer: hover, click to select, drag or two fingers to pan, pinch to zoom ---------- */

  const pointers = useRef<Pointers>(new Map());
  const drag = useRef<{ x: number; moved: boolean; pinch: { d: number } | null } | null>(null);

  const locate = (e: { clientX: number; clientY: number }, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const width = rect.width;
    const ms = msAt(winRef.current, width, x);
    const px = 1 / scaleOf(winRef.current, width);
    const col = Math.floor(x);
    const from = msAt(winRef.current, width, col);
    const placed = trackAt(layout, y + (scroller.current?.scrollTop ?? 0));
    return { x, y, ms, px, span: [from, from + px] as const, placed, width };
  };

  const setHoverAt = (e: ReactPointerEvent<HTMLElement>) => {
    const at = locate(e, e.currentTarget);
    const trackId = at.placed?.track.id ?? null;
    hoverMs.current = at.ms;
    if (trackId !== hoverTrack.current) {
      hoverTrack.current = trackId;
      pushLanes();
    }
    renderer.current?.setOverlay({ playheadMs: playhead.current, hoverMs: at.ms });
    setHover(trackId === null ? null : { trackId, ms: at.ms, spanMs: at.span, x: at.x, y: at.y });
  };

  const clearHover = () => {
    hoverMs.current = null;
    hoverTrack.current = null;
    setHover(null);
    pushLanes();
    renderer.current?.setOverlay({ playheadMs: playhead.current, hoverMs: null });
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    e.currentTarget.focus({ preventScroll: true });
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
    const two = spread(pointers.current);
    drag.current = { x: e.clientX, moved: false, pinch: two ? { d: two.d } : null };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) {
      setHoverAt(e);
      return;
    }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const rect = e.currentTarget.getBoundingClientRect();
    const two = spread(pointers.current);
    if (two && d.pinch) {
      if (two.d > 0 && d.pinch.d > 0)
        zoomBy(d.pinch.d / two.d, Math.min(1, Math.max(0, (two.x - rect.left) / rect.width)));
      d.pinch = { d: two.d };
      d.moved = true;
      return;
    }
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 4) return;
    d.moved = true;
    d.x = e.clientX;
    panByMs(-dx / scaleOf(winRef.current, rect.width));
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLElement>) => {
    pointers.current.delete(e.pointerId);
    const d = drag.current;
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    if (pointers.current.size > 0) return;
    drag.current = null;
    if (!d || d.moved) return;
    const at = locate(e, e.currentTarget);
    const track = at.placed?.track;
    if (track?.kind !== "state") return;
    const ui = useUi.getState();
    if (e.shiftKey || e.metaKey) ui.toggleSelected(track.block);
    else ui.select([track.block]);
  };

  // Wheel: pinch or ⌘/Ctrl zooms at the pointer, a sideways swipe pans time, up and down scroll
  // the lanes natively. Non-passive, so a pinch never zooms the page.
  const surface = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = surface.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const intent = wheelIntent(e);
      const rect = el.getBoundingClientRect();
      if (intent.kind === "zoom") {
        e.preventDefault();
        zoomBy(1 / intent.factor, Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
      } else if (Math.abs(intent.dx) > Math.abs(intent.dy)) {
        e.preventDefault();
        panByMs(-intent.dx / scaleOf(winRef.current, rect.width));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const following = isFollowing(view);
  return (
    <div className="flex h-full min-h-0 flex-col" data-handle="timeline">
      <TimelineHeader
        commands={commands}
        following={following}
        note={phaseNote(phase, history)}
        window={w}
      />
      <div className="flex h-6 shrink-0 hairline-b">
        <div className="flex w-40 shrink-0 items-center px-2 text-11 text-faint hairline-r">
          {t("dock.modelTime")}
        </div>
        <TimeAxis
          window={w}
          width={columnSize.w}
          horizonMs={history.horizonMs}
          warmupMs={history.warmupMs}
          canSeek={seekable}
          disabledReason={seekReason.ok ? null : seekReason.reason}
        />
      </div>
      <div
        ref={scroller}
        className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
        onScroll={(e) => renderer.current?.setScroll(e.currentTarget.scrollTop)}
      >
        <div className="flex" style={{ height: layout.height }}>
          <TrackLabels tracks={layout.tracks} bandsEmpty={bandsEmpty} />
          <div ref={column} className="relative min-w-0 flex-1">
            <div
              ref={surface}
              role="application"
              aria-roledescription={t("timeline.label")}
              // Focused on press so the timeline keys apply after a click; keyboard users reach
              // the same keys from the time ruler, the tab stop for the lanes.
              tabIndex={-1}
              aria-label={t("timeline.lanes")}
              {...keySurface}
              data-handle="timeline:lanes"
              className="sticky top-0 cursor-default touch-none overflow-hidden"
              style={{ height: viewportH }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onPointerLeave={clearHover}
            >
              <canvas ref={lanesCanvas} className="absolute inset-0 size-full" />
              <canvas ref={overlayCanvas} className="absolute inset-0 size-full" />
              <Readout history={history} tracks={byId} width={columnSize.w} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Bands with no time in this run, so their label can say "None in this run". */
function useBandsEmpty(history: Readonly<RunHistory>, version: number): ReadonlySet<string> {
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` marks each in-place change.
  return useMemo(() => {
    const empty = new Set(["band:offShift", "band:down"]);
    for (const lane of Object.values(history.objects)) {
      for (const code of lane.state) {
        const s = history.states[code];
        if (s === "offShift") empty.delete("band:offShift");
        if (s === "down") empty.delete("band:down");
      }
      for (const m of lane.merged) {
        if ((m.stateMs[history.states.indexOf("offShift")] ?? 0) > 0) empty.delete("band:offShift");
        if ((m.stateMs[history.states.indexOf("down")] ?? 0) > 0) empty.delete("band:down");
      }
      if (empty.size === 0) break;
    }
    return empty;
  }, [history, version]);
}

/** What the header says about a run that can no longer move. */
function phaseNote(phase: RunPhase, h: Readonly<RunHistory>): string | null {
  const at = formatClock(h.nowMs / 1000);
  if (phase.kind === "failed") return t("timeline.failedNote", { time: at });
  if (phase.kind === "stopped") return t("timeline.stoppedNote", { time: at });
  return null;
}

function TimelineHeader({
  commands,
  following,
  note,
  window: w,
}: {
  commands: readonly CommandSpec[];
  following: boolean;
  note: string | null;
  window: TimeWindow;
}) {
  const cmd = (id: Parameters<typeof findCommand>[1]) => findCommand(commands, id);
  const follow = cmd("timeline.follow");
  return (
    <div className="flex h-8 shrink-0 items-center gap-1 pr-1.5 pl-1 hairline-b">
      <CommandIconButton command={cmd("timeline.stepBack")} size="sm" />
      <CommandIconButton command={cmd("timeline.playPause")} size="sm" />
      <CommandIconButton command={cmd("timeline.stepForward")} size="sm" />
      <span className="mx-1 h-4 w-px shrink-0 bg-line" aria-hidden />
      <CommandIconButton command={cmd("timeline.zoomOut")} size="sm" />
      <CommandIconButton command={cmd("timeline.zoomIn")} size="sm" />
      <CommandIconButton command={cmd("timeline.zoomFit")} size="sm" />
      <Button
        size="sm"
        variant="ghost"
        aria-pressed={following}
        data-handle="timeline:follow"
        aria-disabled={!follow.enabled.ok || undefined}
        className={cx(following ? "text-fg" : "text-muted-foreground")}
        onClick={() => {
          if (follow.enabled.ok) followLive();
        }}
      >
        <Icon name="live" />
        {follow.label}
      </Button>
      <span className="mx-1 h-4 w-px shrink-0 bg-line" aria-hidden />
      {note && (
        <span
          className="max-w-64 shrink-0 truncate text-12 text-muted-foreground"
          title={note}
          data-handle="timeline:note"
        >
          {note}
        </span>
      )}
      <StateLegend
        states={LEGEND_STATES}
        label={(s) => t(`state.${s}`)}
        className="min-w-0 flex-nowrap overflow-hidden"
      />
      <span
        className="ml-auto shrink-0 pl-2 font-mono text-11 text-faint tnum"
        data-handle="timeline:span"
      >
        {t("timeline.span", {
          from: formatClock(w.fromMs / 1000),
          to: formatClock(w.toMs / 1000),
        })}
      </span>
    </div>
  );
}
