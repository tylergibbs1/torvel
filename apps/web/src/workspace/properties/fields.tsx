import {
  cx,
  Icon,
  IconButton,
  Input,
  NumberInput,
  Popover,
  PopoverTitle,
  Pressable,
  UnitSelect,
  useFieldControl,
} from "@torvel/ui";
import { useEffect, useState } from "react";
import {
  type Distribution,
  formatDistribution,
  formatTiming,
  type ReadResult,
  readDistribution,
  readTiming,
  TIME_UNITS,
  type TimeUnit,
  type Timing,
  timingMeanSeconds,
} from "../../data/distribution.ts";
import type { Assumption, AssumptionStatus, Duration } from "../../data/types.ts";
import { formatDuration } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";

/** A parser message's first clause for the helper line; the whole message is its tooltip. */
export function shortError(
  message: string,
): { message: string } | { message: string; detail: string } {
  const cut = message.search(/\.\s/);
  return cut < 0 ? { message } : { message: message.slice(0, cut), detail: message };
}

/**
 * Expression entry as modellers type it — `triangular(2, 3, 5)` — with live parsing. An
 * invalid draft is kept with its reason in the row's helper line; it never reaches the model.
 * Enter or blur commits a valid draft, Esc restores the model value.
 */
export function DistributionField({
  value,
  onChange,
  label,
}: {
  value: Distribution;
  onChange: (d: Distribution) => void;
  label: string;
}) {
  return (
    <TimeTextField
      value={value}
      onChange={onChange}
      label={label}
      read={readDistribution}
      format={formatDistribution}
    />
  );
}

/** A Delay or Service time: a distribution, or an expression computed for each entity. */
export function TimingField({
  value,
  onChange,
  label,
}: {
  value: Timing;
  onChange: (d: Timing) => void;
  label: string;
}) {
  return (
    <TimeTextField
      value={value}
      onChange={onChange}
      label={label}
      read={readTiming}
      format={formatTiming}
    />
  );
}

function TimeTextField<V extends Timing>({
  value,
  onChange,
  label,
  read,
  format,
}: {
  value: V;
  onChange: (d: V) => void;
  label: string;
  read: (text: string, unit: TimeUnit) => ReadResult<V>;
  format: (d: V) => string;
}) {
  const committed = format(value);
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? committed;
  const parsed = read(text, value.unit);
  const report = useFieldControl()?.report;

  useEffect(() => {
    if (!parsed.ok) {
      report?.({ kind: "invalid", ...shortError(parsed.error.message) });
      return;
    }
    const mean = timingMeanSeconds(parsed.value);
    const derived =
      mean === null ? t("field.computed") : t("field.mean", { value: formatDuration(mean) });
    report?.({ kind: draft !== null && draft !== committed ? "draft" : "idle", derived });
  });
  useEffect(() => () => report?.({ kind: "idle" }), [report]);

  const commit = () => {
    if (draft === null || !parsed.ok) return;
    onChange(parsed.value);
    setDraft(null);
  };

  return (
    <Input
      mono
      aria-label={label}
      aria-invalid={!parsed.ok}
      spellCheck={false}
      autoComplete="off"
      value={text}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setDraft(null);
      }}
      unitSelect={
        <UnitSelect
          aria-label={t("field.unit", { label })}
          value={value.unit}
          units={TIME_UNITS}
          onValueChange={(unit) => onChange({ ...value, unit })}
        />
      }
    />
  );
}

export function DurationField({
  value,
  onChange,
  label,
}: {
  value: Duration;
  onChange: (d: Duration) => void;
  label: string;
}) {
  return (
    <NumberInput
      aria-label={label}
      value={value.value}
      min={0}
      step={1}
      onChange={(v) => onChange({ ...value, value: v })}
      unitSelect={
        <UnitSelect
          aria-label={t("field.unit", { label })}
          value={value.unit}
          units={TIME_UNITS}
          onValueChange={(unit) => onChange({ ...value, unit })}
        />
      }
    />
  );
}

const STATUSES = [
  "measured",
  "imported",
  "estimated",
  "unknown",
] as const satisfies readonly AssumptionStatus[];

/**
 * Where a field's value comes from: provenance, so a neutral chip, never a state or pending
 * colour (amber means pending). Unset, it is an icon button revealed while its row is hovered
 * or holds focus; set, a chip with the status that always shows. Its popover explains each status,
 * checks the current one and keeps a free-text source note. A row that cannot be edited shows a
 * set status as plain text and an unset one not at all.
 */
export function AssumptionControl({
  assumption,
  onChange,
  handle,
  editable,
}: {
  assumption: Assumption | undefined;
  onChange: (next: Assumption) => void;
  handle: string;
  editable: boolean;
}) {
  const status = assumption?.status;
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(assumption?.source ?? "");
  const saveNote = () => {
    const source = note.trim();
    if (status === undefined || source === (assumption?.source ?? "")) return;
    onChange({ status, ...(source ? { source } : {}) });
  };
  const chip = status && (
    <>
      {status === "unknown" && <Icon name="help" size={12} />}
      {t(`assumption.${status}`)}
    </>
  );
  if (!editable)
    return status ? (
      <span className={"flex items-center gap-0.5 text-12 leading-4 text-muted-foreground"}>
        {chip}
      </span>
    ) : null;
  const trigger = status ? (
    <Pressable
      variant="chip"
      data-handle={handle}
      aria-label={t("field.assumption", { status: t(`assumption.${status}`) })}
      {...(assumption?.source ? { title: assumption.source } : {})}
      className="gap-0.5 py-0 leading-5"
    >
      {chip}
    </Pressable>
  ) : (
    <IconButton
      size="sm"
      data-reveal
      data-handle={handle}
      label={t("assumption.add")}
      icon={<Icon name="labels" />}
      className="text-faint"
    />
  );
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (!o) saveNote();
        else setNote(assumption?.source ?? "");
        setOpen(o);
      }}
      align="end"
      side="bottom"
      className="flex w-72 flex-col gap-2 p-2"
      trigger={trigger}
      {...(status ? {} : { tooltip: t("assumption.title") })}
    >
      <PopoverTitle className="px-1 text-12 font-medium text-muted-foreground">
        {t("assumption.title")}
      </PopoverTitle>
      <div className="flex flex-col" role="radiogroup" aria-label={t("assumption.title")}>
        {STATUSES.map((s) => (
          <Pressable
            key={s}
            variant="bare"
            role="radio"
            aria-checked={s === status}
            data-handle={`${handle}:${s}`}
            onClick={() => {
              const source = note.trim();
              onChange({ status: s, ...(source ? { source } : {}) });
              setOpen(false);
            }}
            className="h-auto items-start justify-start gap-2 rounded-md px-1 py-1 text-left hover:bg-hover"
          >
            <Icon
              name="check"
              className={cx("mt-0.5 size-3.5 shrink-0", s === status ? "text-fg" : "invisible")}
            />
            <span className="flex min-w-0 flex-col">
              {/* ui-discipline-ignore: one fixed label per option in the list; it never swaps */}
              <span className="text-13 text-fg">{t(`assumption.${s}`)}</span>
              <span className="text-12 whitespace-normal text-faint">
                {t(`assumption.${s}.meaning`)}
              </span>
            </span>
          </Pressable>
        ))}
      </div>
      <span className="px-1 pt-1 text-12 text-muted-foreground" aria-hidden>
        {t("assumption.source")}
      </span>
      <Input
        aria-label={t("assumption.source")}
        placeholder={status ? t("assumption.sourcePlaceholder") : t("assumption.sourceNeedsStatus")}
        disabled={status === undefined}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={saveNote}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            saveNote();
            setOpen(false);
          }
        }}
        data-handle={`${handle}:source`}
      />
    </Popover>
  );
}
