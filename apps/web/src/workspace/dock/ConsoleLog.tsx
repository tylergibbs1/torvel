import { cx, Pressable, SegmentedControl } from "@unbuilt/ui";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LogEntry } from "../../data/types.ts";
import { formatClock } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useDoc } from "../../state/model-store.ts";
import { useRunLog } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { CommandTextButton } from "../CommandButton.tsx";
import { findCommand, useCommands } from "../commands.tsx";

export function ConsoleLog() {
  const log = useRunLog();
  const doc = useDoc();
  const [filter, setFilter] = useState<"all" | "warn">("all");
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
        <span className="font-mono text-11 text-faint tnum">
          {t("console.count", { n: log.length })}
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
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        className="min-h-0 flex-1 overflow-y-auto py-1 font-mono text-11 leading-5 tnum"
        role="log"
        aria-live="off"
      >
        {log.length === 0 && (
          <div className="flex flex-col items-center gap-3 px-3 py-6 font-sans text-13 text-muted-foreground">
            <p>{t("console.empty")}</p>
            <RunButton />
          </div>
        )}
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

/** One log line. Rows never change once written, so appends render only the new ones. */
const LogRow = memo(function LogRow({ e, name }: { e: LogEntry; name: string | null }) {
  return (
    <div className="log-row grid grid-cols-[--spacing(21)_--spacing(11)_--spacing(30)_1fr] gap-3 px-3 hover:bg-hover">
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
          onClick={() => e.object && useUi.getState().select([e.object])}
          data-handle={`console:object:${e.object}`}
        >
          {name}
        </Pressable>
      ) : (
        <span className="text-faint">—</span>
      )}
      <span className="truncate text-fg">{e.message}</span>
    </div>
  );
});
