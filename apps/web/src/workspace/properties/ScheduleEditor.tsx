import { Button, Icon, IconButton, Input, Section, Tooltip, UnitSelect } from "@torvel/ui";
import { useState } from "react";
import { TIME_UNITS } from "../../data/distribution.ts";
import {
  calendarRows,
  newSchedule,
  type ScheduleTable,
  scheduleTable,
  tableSchedule,
  withUnit,
} from "../../data/schedules.ts";
import type { ModelDocument, WorkSchedule } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useModelStore } from "../../state/model-store.ts";
import { TimeCell } from "./TimeCell.tsx";

/** Shift calendars the model's Services and pools follow: add, edit, remove. */
export function SchedulesSection({ doc }: { doc: ModelDocument }) {
  const store = useModelStore();
  const save = (schedules: readonly WorkSchedule[]) =>
    store.getState().setSchedules(schedules, t("props.editSchedules"));
  const replace = (s: WorkSchedule) => save(doc.schedules.map((x) => (x.id === s.id ? s : x)));
  return (
    <Section title={t("props.schedules")} data-handle="props:schedules">
      <div className="flex flex-col gap-4">
        {doc.schedules.length === 0 && (
          <span className="block text-12 text-muted-foreground">{t("props.schedulesEmpty")}</span>
        )}
        {doc.schedules.map((s) => (
          <ScheduleCard
            key={s.id}
            schedule={s}
            onChange={replace}
            onRemove={() => save(doc.schedules.filter((x) => x.id !== s.id))}
          />
        ))}
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          data-handle="props:schedules:add"
          onClick={() =>
            save([
              ...doc.schedules,
              newSchedule(doc.schedules, (n) => t("props.newSchedule", { n })),
            ])
          }
        >
          <Icon name="plus" />
          {t("props.addSchedule")}
        </Button>
      </div>
    </Section>
  );
}

function ScheduleCard({
  schedule,
  onChange,
  onRemove,
}: {
  schedule: WorkSchedule;
  onChange: (s: WorkSchedule) => void;
  onRemove: () => void;
}) {
  const table = scheduleTable(schedule);
  const set = (next: ScheduleTable) => onChange(tableSchedule(next, schedule));
  const handle = `props:schedule:${schedule.id}`;
  return (
    <div className="flex flex-col gap-2" data-reveal-scope data-handle={handle}>
      <div className="flex items-center gap-1">
        <NameInput schedule={schedule} onChange={onChange} />
        <Tooltip content={t("props.removeSchedule", { name: schedule.name })}>
          <IconButton
            size="sm"
            data-reveal
            label={t("props.removeSchedule", { name: schedule.name })}
            icon={<Icon name="trash" />}
            onClick={onRemove}
          />
        </Tooltip>
      </div>
      <div className="flex items-center gap-2 text-12">
        <span className="flex-1 text-muted-foreground">{t("props.scheduleCycle")}</span>
        <TimeCell
          label={t("props.scheduleCycle")}
          value={table.cycle}
          placeholder=""
          accept={(v) => v > 0}
          onCommit={(cycle) => cycle !== null && set({ ...table, cycle })}
          handle={`${handle}:cycle`}
        />
        <UnitSelect
          aria-label={t("props.scheduleUnit")}
          value={table.unit}
          units={TIME_UNITS}
          onValueChange={(unit) => set(withUnit(table, unit))}
        />
      </div>
      <CalendarView schedule={schedule} />
      <SpanTable
        title={t("props.shifts")}
        rows={table.shifts}
        withUnits
        add={t("props.addShift")}
        onChange={(shifts) => set({ ...table, shifts })}
        blank={{ start: 0, end: table.cycle, capacity: null }}
        handle={`${handle}:shifts`}
      />
      <SpanTable
        title={t("props.breaks")}
        rows={table.breaks}
        add={t("props.addBreak")}
        onChange={(breaks) => set({ ...table, breaks })}
        blank={{ start: 0, end: 0 }}
        handle={`${handle}:breaks`}
      />
      <SpanTable
        title={t("props.exceptions")}
        hint={t("props.exceptionsHint")}
        rows={table.exceptions}
        add={t("props.addException")}
        onChange={(exceptions) => set({ ...table, exceptions })}
        blank={{ start: 0, end: table.cycle }}
        handle={`${handle}:exceptions`}
      />
    </div>
  );
}

function NameInput({
  schedule,
  onChange,
}: {
  schedule: WorkSchedule;
  onChange: (s: WorkSchedule) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const name = draft ?? schedule.name;
  return (
    <Input
      aria-label={t("props.scheduleName")}
      aria-invalid={name.trim() === ""}
      frameClassName="h-7 min-w-0 flex-1"
      className="text-13 font-medium"
      value={name}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft.trim() !== "" && draft.trim() !== schedule.name)
          onChange({ ...schedule, name: draft.trim() });
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}

type Span = { start: number; end: number; capacity?: number | null };

/** Rows of start and end (and units on duty for shifts), in the schedule's unit. */
function SpanTable<S extends Span>({
  title,
  hint,
  rows,
  withUnits = false,
  add,
  onChange,
  blank,
  handle,
}: {
  title: string;
  hint?: string;
  rows: readonly S[];
  withUnits?: boolean;
  add: string;
  onChange: (rows: S[]) => void;
  blank: S;
  handle: string;
}) {
  const put = (i: number, patch: Partial<S>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="flex flex-col gap-1 text-12" data-handle={handle}>
      <div className="flex items-baseline gap-2">
        <span className="font-medium">{title}</span>
        {hint && <span className="text-faint">{hint}</span>}
      </div>
      {rows.length > 0 && (
        <div className="flex gap-1 text-faint" aria-hidden>
          <span className="w-14 text-right">{t("props.spanStart")}</span>
          <span className="w-14 text-right">{t("props.spanEnd")}</span>
          {withUnits && <span className="w-14 text-right">{t("props.shiftUnits")}</span>}
        </div>
      )}
      {rows.map((r, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity but their place.
        <div key={i} className="flex items-center gap-1" data-reveal-scope>
          <TimeCell
            label={`${title} ${i + 1}: ${t("props.spanStart")}`}
            value={r.start}
            placeholder="0"
            onCommit={(v) => put(i, { start: v ?? 0 } as Partial<S>)}
            handle={`${handle}:${i}:start`}
          />
          <TimeCell
            label={`${title} ${i + 1}: ${t("props.spanEnd")}`}
            value={r.end}
            placeholder="0"
            accept={(v) => v > 0}
            onCommit={(v) => v !== null && put(i, { end: v } as Partial<S>)}
            handle={`${handle}:${i}:end`}
          />
          {withUnits && (
            <TimeCell
              label={`${title} ${i + 1}: ${t("props.shiftUnits")}`}
              value={r.capacity ?? null}
              placeholder={t("props.allUnits")}
              accept={(v) => Number.isInteger(v) && v > 0}
              onCommit={(capacity) => put(i, { capacity } as Partial<S>)}
              handle={`${handle}:${i}:units`}
            />
          )}
          <Tooltip content={t("props.removeRow", { name: `${title} ${i + 1}` })}>
            <IconButton
              size="sm"
              data-reveal
              label={t("props.removeRow", { name: `${title} ${i + 1}` })}
              icon={<Icon name="trash" />}
              onClick={() => onChange(rows.filter((_, j) => j !== i))}
            />
          </Tooltip>
        </div>
      ))}
      <Button
        variant="ghost"
        size="sm"
        className="self-start"
        data-handle={`${handle}:add`}
        onClick={() => onChange([...rows, blank])}
      >
        <Icon name="plus" />
        {add}
      </Button>
    </div>
  );
}

/** The cycle at a glance: a row per day (a 168 h cycle shows a week), shifts with breaks cut out. */
function CalendarView({ schedule }: { schedule: WorkSchedule }) {
  const rows = calendarRows(schedule);
  return (
    <div
      role="img"
      aria-label={t("props.calendarView", {
        name: schedule.name,
        shifts: schedule.shifts.length,
        breaks: schedule.breaks.length,
      })}
      className="flex flex-col gap-0.5"
    >
      {rows.map((bands, r) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a row is the r-th day of the cycle.
        <div key={r} className="flex items-center gap-2">
          {rows.length > 1 && (
            <span className="w-10 shrink-0 text-11 text-faint tnum">
              {t("props.scheduleDay", { day: r + 1 })}
            </span>
          )}
          <div className="relative h-2.5 flex-1 overflow-hidden rounded-sm bg-surface-2">
            {bands.map((b) => (
              <span
                key={`${b.kind}-${b.from}`}
                className={`absolute inset-y-0 ${b.kind === "shift" ? "bg-busy" : "bg-off-shift"}`}
                style={{ left: `${b.from * 100}%`, width: `${(b.to - b.from) * 100}%` }}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
