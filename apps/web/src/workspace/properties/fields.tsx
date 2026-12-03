import {
  Badge,
  type BadgeTone,
  cx,
  fieldFrame,
  Input,
  Menu,
  NumberInput,
  Pressable,
  Select,
  Switch,
} from "@unbuilt/ui";
import { useId, useState } from "react";
import {
  type Distribution,
  formatDistribution,
  meanSeconds,
  parseDistribution,
  TIME_UNITS,
  type TimeUnit,
} from "../../data/distribution.ts";
import type { AssumptionStatus, Capacity, Duration } from "../../data/types.ts";
import { formatDuration } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";

export function UnitSelect({
  value,
  onChange,
  label,
}: {
  value: TimeUnit;
  onChange: (u: TimeUnit) => void;
  label: string;
}) {
  return (
    <Select
      aria-label={label}
      appearance="ghost"
      value={value}
      onValueChange={onChange}
      items={TIME_UNITS.map((u) => ({ value: u, label: u }))}
      className="-mr-1 h-5 gap-0.5 px-1 font-mono text-11 text-muted-foreground"
      popupClassName="min-w-20"
    />
  );
}

/**
 * Expression entry as AnyLogic users type it — `triangular(2, 3, 5)` — with live parsing.
 * Invalid drafts stay local and never reach the model; Enter or blur commits a valid one.
 */
export function DistributionField({
  value,
  onChange,
  label,
  id,
}: {
  value: Distribution;
  onChange: (d: Distribution) => void;
  label: string;
  id?: string;
}) {
  const committed = formatDistribution(value);
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? committed;
  const parsed = parseDistribution(text, value.unit);
  const errorId = useId();

  const commit = () => {
    if (draft !== null && parsed.ok) onChange(parsed.value);
    setDraft(null);
  };

  return (
    <div className="flex flex-col gap-1">
      <Input
        {...(id ? { id } : {})}
        mono
        aria-label={label}
        aria-invalid={!parsed.ok}
        aria-describedby={errorId}
        spellCheck={false}
        autoComplete="off"
        value={text}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") setDraft(null);
        }}
        trailing={
          <UnitSelect
            label={t("field.unit", { label })}
            value={value.unit}
            onChange={(unit) => onChange({ ...value, unit })}
          />
        }
      />
      <div
        id={errorId}
        aria-live="polite"
        className={cx("min-h-4 text-11", parsed.ok ? "text-faint" : "text-danger")}
      >
        {parsed.ok ? (
          <span className="tnum">
            {t("field.mean", { value: formatDuration(meanSeconds(parsed.value)) })}
            {draft !== null && draft !== committed && (
              <span className="text-muted-foreground">{t("field.enterToApply")}</span>
            )}
          </span>
        ) : (
          parsed.error.message
        )}
      </div>
    </div>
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
      unit={
        <UnitSelect
          label={t("field.unit", { label })}
          value={value.unit}
          onChange={(unit) => onChange({ ...value, unit })}
        />
      }
    />
  );
}

export function CapacityField({
  value,
  onChange,
  label,
  unit = t("field.entities"),
}: {
  value: Capacity;
  onChange: (c: Capacity) => void;
  label: string;
  unit?: string;
}) {
  const unbounded = value.kind === "unbounded";
  const [last, setLast] = useState(value.kind === "finite" ? value.value : 10);
  return (
    <div className="flex items-center gap-2">
      {unbounded ? (
        <div className={cx(fieldFrame, "flex-1 text-faint")}>
          <span className="font-mono text-12">{t("field.infinity")}</span>
          <span className="text-12">{t("field.unbounded")}</span>
        </div>
      ) : (
        <NumberInput
          aria-label={label}
          className="flex-1"
          value={value.value}
          min={0}
          integer
          unit={unit}
          onChange={(v) => {
            setLast(v);
            onChange({ kind: "finite", value: v });
          }}
        />
      )}
      <span className="flex shrink-0 items-center gap-1.5 text-12 text-muted-foreground">
        <Switch
          aria-label={t("field.unboundedToggle", { label })}
          checked={unbounded}
          onCheckedChange={(on) =>
            onChange(on ? { kind: "unbounded" } : { kind: "finite", value: last })
          }
        />
        {t("field.infinity")}
      </span>
    </div>
  );
}

const ASSUMPTION_TONE: Record<AssumptionStatus, BadgeTone> = {
  measured: "success",
  imported: "neutral",
  estimated: "warning",
  unknown: "danger",
};

export function AssumptionChip({
  status,
  onChange,
}: {
  status: AssumptionStatus;
  onChange: (s: AssumptionStatus) => void;
}) {
  return (
    <Menu
      align="end"
      trigger={
        <Pressable
          variant="bare"
          className="rounded-chip"
          aria-label={t("field.assumption", { status: t(`assumption.${status}`) })}
          onClick={(e) => e.stopPropagation()}
        >
          <Badge tone={ASSUMPTION_TONE[status]}>
            <span className="size-1 rounded-full bg-current" aria-hidden />
            {t(`assumption.${status}`)}
          </Badge>
        </Pressable>
      }
      entries={(["measured", "imported", "estimated", "unknown"] as const).map((s) => ({
        label: t(`assumption.${s}`),
        onSelect: () => onChange(s),
      }))}
    />
  );
}
