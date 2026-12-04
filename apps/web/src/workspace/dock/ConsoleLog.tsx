import { cx, Pressable, SegmentedControl, Switch } from "@torvel/ui";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LogEntry } from "../../data/types.ts";
import { formatClock } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useDoc } from "../../state/model-store.ts";
import { type RunPhase, useRunPhase } from "../../state/run-phase.ts";
import { LOG_CAP, useRunLog } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { CommandTextButton } from "../CommandButton.tsx";
import { findCommand, useCommands } from "../commands.tsx";
import { TimingsTable } from "./TimingsTable.tsx";

/**
 * What an empty log says for where the run is; only with no run does it offer to start one.
 * A failed run always logs its error, so its line covers a failure before any event.
 */
export function consoleEmptyCopy(phase: RunPhase): { text: string; offerRun: boolean } {
  switch (phase.kind) {
    case "idle":
      return { text: t("console.empty"), offerRun: true };
    case "starting":
      return { text: t("console.emptyStarting"), offerRun: false };
    case "running":
    case "paused":
      return { text: t("console.emptyLive"), offerRun: false };
    case "finished":
    case "stopped":
      return { text: t("console.emptyEnded"), offerRun: false };
    case "failed":
      return { text: t("console.emptyFailed"), offerRun: false };
  }
}

export function ConsoleLog() {
  const log = useRunLog();
  const phase = useRunPhase();
  const doc = useDoc();
  const [filter, setFilter] = useState<"all" | "warn">("all");
  const [showTimings, setShowTimings] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const rows = useMemo(
    () => (filter === "all" ? log : log.filter((e) => e.level !== "info")),
    [log, filter],
  );

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current && rows.length) el.scrollTop = el.scrollHeight;
  }, [rows]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 px-3 hairline-b">
        <span className="text-12 text-muted-foreground tnum" data-handle="console:count">
          {log.length >= LOG_CAP
            ? t("console.countCapped", { count: log.length })
            : t("console.count", { count: log.length })}
        </span>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-2 text-12 text-muted-foreground">
            <Switch
              checked={showTimings}
              onCheckedChange={setShowTimings}
              aria-label={t("console.timings")}
              data-handle="console:timings-toggle"
            />
            {t("console.timings")}
          </span>
          <SegmentedControl
            size="sm"
            aria-label={t("console.filter")}
            value={filter}
            onValueChange={setFilter}
            options={[
              { value: "all", label: t("console.all") },
              { value: "warn", label: t("console.warnings") },
            ]}
          />
        </div>
      </div>
      {/* The switch swaps the log for the timings, in the same box: nothing below moves. */}
      {showTimings && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <TimingsTable />
        </div>
      )}
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        className={cx(
          "min-h-0 flex-1 overflow-y-auto py-1 font-mono text-11 leading-5 tnum",
          showTimings && "hidden",
        )}
        role="log"
        aria-live="off"
      >
        {log.length === 0 && <ConsoleEmpty phase={phase} />}
        {log.length > 0 && rows.length === 0 && (
          <p className="px-3 py-6 text-center font-sans text-13 text-muted-foreground">
            {t("console.noWarnings")}
          </p>
        )}
        {rows.map((e) => (
          <LogRow
            key={e.seq}
            e={e}
            name={e.object ? (doc.blocks[e.object]?.name ?? e.object) : null}
          />
        ))}
      </div>
    </div>
  );
}

function ConsoleEmpty({ phase }: { phase: RunPhase }) {
  const { text, offerRun } = consoleEmptyCopy(phase);
  return (
    <div
      className="flex flex-col items-center gap-3 px-3 py-6 font-sans text-13 text-muted-foreground"
      data-handle="console:empty"
      data-phase={phase.kind}
    >
      <p>{text}</p>
      {offerRun && <RunButton />}
    </div>
  );
}

/** The empty state's Run button; its own component so command state does not re-render rows. */
function RunButton() {
  const commands = useCommands();
  return (
    <CommandTextButton
      command={findCommand(commands, "run.toggle")}
      size="sm"
      variant="secondary"
      data-handle="console:run"
    >
      {t("cmd.run.toggle")}
    </CommandTextButton>
  );
}

/**
 * One log line. Rows never change once written, so appends render only the new ones. An error
 * shows its whole message, wrapped: it is what the user opened Console to read.
 */
const LogRow = memo(function LogRow({ e, name }: { e: LogEntry; name: string | null }) {
  return (
    <div
      className="log-row grid grid-cols-[--spacing(21)_--spacing(11)_--spacing(30)_1fr] items-start gap-3 px-3 hover:bg-hover"
      data-level={e.level}
    >
      <span className="text-faint">{formatClock(e.time)}</span>
      <span
        className={cx(
          e.level === "warn" ? "text-warning" : e.level === "error" ? "text-danger" : "text-faint",
        )}
      >
        {e.level}
      </span>
      {e.object ? (
        <Pressable
          variant="link"
          // The row's own type, not the link's default size: the source sits in the log's grid.
          className="min-w-0 justify-start truncate font-mono text-11 leading-5"
          onClick={() => e.object && useUi.getState().select([e.object])}
          data-handle={`console:object:${e.object}`}
        >
          {name}
        </Pressable>
      ) : (
        <span className="text-faint">—</span>
      )}
      {e.level === "error" ? (
        <span className="break-words whitespace-pre-wrap text-fg">{e.message}</span>
      ) : (
        <span className="truncate text-fg" title={e.message}>
          {e.message}
        </span>
      )}
    </div>
  );
});
