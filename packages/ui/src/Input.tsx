import {
  forwardRef,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useState,
} from "react";
import { InputGroup, InputGroupAddon, InputGroupInput } from "#components/input-group";
import { cn } from "#lib/utils";
import { useScopeReason } from "./edit-scope.ts";
import { type ControlStatus, FieldHelp, useFieldControl, useFieldMessages } from "./Field.tsx";

/**
 * Editable fields sit on the control surface with `shadow-field`: Pascal's control shadow plus a
 * 3:1 frame (line-control), so the field is findable without its label.
 */
const FIELD = "h-7 rounded-md bg-control text-13 text-foreground shadow-field";

/** Read-only displays that sit in a form column next to inputs: same box, no editable frame. */
export const fieldFrame =
  "flex h-7 items-center gap-1.5 rounded-md bg-surface-2 px-2 text-13 text-foreground edge";

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  leading?: ReactNode;
  trailing?: ReactNode;
  /** A selectable unit as the field's trailing segment (UnitSelect). */
  unitSelect?: ReactNode;
  mono?: boolean;
  /** field: form control · bare: no frame (command palette) · inline: title-sized, frame on hover/focus · compact: in-place rename on a canvas node. */
  appearance?: "field" | "bare" | "inline" | "compact";
  frameClassName?: string;
}

const frames = {
  field: FIELD,
  bare: "h-full bg-transparent text-15 shadow-none has-[[data-slot=input-group-control]:focus-visible]:ring-0",
  inline: "-ml-1.5 h-7 bg-transparent text-15 font-medium shadow-none hover:bg-hover",
  compact:
    "-my-0.5 -ml-1 h-5 rounded-sm bg-surface-1 text-12 font-medium shadow-none ring-1 ring-ring",
} as const;

const size = {
  field: "text-13 md:text-13",
  bare: "text-15 md:text-15",
  inline: "text-15 font-medium md:text-15",
  compact: "text-12 font-medium md:text-12",
} as const;
const padding = { field: "px-2", bare: "px-0", inline: "px-1.5", compact: "px-1" } as const;

/** shadcn InputGroup + Input with optional leading/trailing addons. */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    leading,
    trailing,
    unitSelect,
    mono = false,
    appearance = "field",
    className,
    frameClassName,
    ...rest
  },
  ref,
) {
  const field = useFieldControl();
  const scoped = useScopeReason() !== null;
  const fromField =
    field && appearance === "field"
      ? {
          id: rest.id ?? field.controlId,
          "aria-describedby": rest["aria-describedby"] ?? field.helpId,
          disabled: rest.disabled ?? (field.state.kind === "disabled" || scoped),
        }
      : scoped
        ? { disabled: rest.disabled ?? true }
        : {};
  return (
    <InputGroup className={cn(frames[appearance], frameClassName)}>
      {leading && (
        <InputGroupAddon
          className={cn(
            "py-0 text-faint",
            appearance === "bare" ? "pl-0 [&>svg]:size-4" : "pl-2 [&>svg]:size-3.5",
          )}
        >
          {leading}
        </InputGroupAddon>
      )}
      <InputGroupInput
        ref={ref}
        className={cn(
          "h-full placeholder:text-faint",
          size[appearance],
          padding[appearance],
          mono && "font-mono text-12 tnum md:text-12",
          className,
        )}
        {...rest}
        {...fromField}
      />
      {trailing && (
        <InputGroupAddon align="inline-end" className="py-0 pr-1">
          {trailing}
        </InputGroupAddon>
      )}
      {unitSelect && (
        <InputGroupAddon align="inline-end" className="self-stretch p-0">
          {unitSelect}
        </InputGroupAddon>
      )}
    </InputGroup>
  );
});

interface NumericChrome {
  /** Fixed unit: plain trailing text inside the field (e.g. "m"). */
  unit?: ReactNode;
  /** A selectable unit: a trailing segment of the field (UnitSelect). */
  unitSelect?: ReactNode;
  /** Short text before the number, e.g. an axis name. */
  leading?: ReactNode;
  min?: number;
  max?: number;
  step?: number;
  /** Only whole numbers are accepted. */
  integer?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  id?: string;
  "aria-label"?: string;
  "data-handle"?: string;
  className?: string;
}

export interface NumberInputProps extends NumericChrome {
  value: number;
  onChange: (value: number) => void;
}

/** How a numeric field reads and writes its value type V (a number, or a number or none). */
export interface NumericCodec<V> {
  /** The field's text for a value. */
  format(value: V): string;
  /** The value typed, or null when the text is not one. */
  parse(text: string, bounds: { min: number; max: number; integer: boolean }): V | null;
  /** ↑/↓ from a value, already clamped to the bounds. */
  step(value: V, delta: number, bounds: { min: number; max: number; step: number }): V;
  equal(a: V, b: V): boolean;
  /**
   * What assistive tech reads for a value: `text` always (browsers keep `now` as a 32-bit float,
   * so 0.2 would be read as 0.20000000298), `now` when the value is a number.
   */
  aria(value: V): { now?: number; text: string };
}

const NUMBER: NumericCodec<number> = {
  format: String,
  parse: parseNumber,
  step: (v, delta, b) => clamp(roundStep(v + delta, b.step), b.min, b.max),
  equal: Object.is,
  aria: (now) => ({ now, text: String(now) }),
};

/**
 * Numeric field with keyboard stepping (↑/↓, Shift = ×10) that commits on Enter or blur. An
 * invalid draft is kept, never silently reverted: the row says why (from min/max/integer) until
 * the user fixes it or presses Esc to restore the model value.
 */
export function NumberInput(props: NumberInputProps) {
  return <NumericInput codec={NUMBER} {...props} />;
}

/** The numeric field for any value type its codec reads and writes (NumberInput, BoundedInput). */
export function NumericInput<V>({
  codec,
  value,
  onChange,
  placeholder,
  unit,
  unitSelect,
  leading,
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY,
  step = 1,
  integer = false,
  disabled,
  autoFocus,
  id,
  className,
  ...aria
}: NumericChrome & {
  codec: NumericCodec<V>;
  value: V;
  onChange: (value: V) => void;
  /** Shown while the field is empty, e.g. "Unlimited". */
  placeholder?: string;
}) {
  /** null: show the model value. A string: what the user typed and has not committed. */
  const [draft, setDraft] = useState<string | null>(null);
  const field = useFieldControl();
  const messages = useFieldMessages();
  const text = draft ?? codec.format(value);
  const parsed = codec.parse(text, { min, max, integer });
  const rule = {
    integer,
    min: Number.isFinite(min) ? min : null,
    max: Number.isFinite(max) ? max : null,
  };
  const message = messages?.numberRule(rule) ?? "";
  const status: ControlStatus =
    parsed === null
      ? { kind: "invalid", message }
      : draft !== null && !codec.equal(parsed, value)
        ? { kind: "draft" }
        : { kind: "idle" };
  const report = field?.report;
  useEffect(() => {
    report?.(status);
  });
  useEffect(() => () => report?.({ kind: "idle" }), [report]);
  const scoped = useScopeReason();
  const locked = disabled || field?.state.kind === "disabled" || scoped !== null;
  const ariaValue = codec.aria(value);
  const ariaText =
    ariaValue.now !== undefined && typeof unit === "string"
      ? `${ariaValue.text} ${unit}`
      : ariaValue.text;

  function commit() {
    if (parsed === null) return;
    if (!codec.equal(parsed, value)) onChange(parsed);
    setDraft(null);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      commit();
      e.currentTarget.select();
    } else if (e.key === "Escape") {
      if (draft !== null) e.stopPropagation();
      setDraft(null);
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const dir = e.key === "ArrowUp" ? 1 : -1;
      const next = codec.step(parsed ?? value, dir * step * (e.shiftKey ? 10 : 1), {
        min,
        max,
        step,
      });
      setDraft(null);
      if (!codec.equal(next, value)) onChange(next);
    }
  }

  const inputId = id ?? field?.controlId;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <InputGroup className={FIELD} data-disabled={locked || undefined}>
        {leading !== undefined && (
          <InputGroupAddon className="py-0 pl-2 text-12 font-normal text-faint">
            {leading}
          </InputGroupAddon>
        )}
        <InputGroupInput
          {...(inputId ? { id: inputId } : {})}
          type="text"
          inputMode={integer ? "numeric" : "decimal"}
          role="spinbutton"
          aria-valuenow={ariaValue.now}
          aria-valuetext={ariaText}
          aria-valuemin={Number.isFinite(min) ? min : undefined}
          aria-valuemax={Number.isFinite(max) ? max : undefined}
          aria-invalid={parsed === null}
          aria-label={aria["aria-label"]}
          aria-describedby={field?.helpId}
          data-handle={aria["data-handle"]}
          disabled={locked}
          autoFocus={autoFocus}
          placeholder={placeholder}
          value={text}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={commit}
          onKeyDown={onKeyDown}
          className="h-full px-2 font-mono text-12 tnum placeholder:font-sans placeholder:text-faint md:text-12"
        />
        {unit !== undefined && (
          <InputGroupAddon
            align="inline-end"
            data-slot="unit"
            className="py-0 pr-2 text-12 font-normal text-faint"
          >
            {unit}
          </InputGroupAddon>
        )}
        {unitSelect !== undefined && (
          <InputGroupAddon align="inline-end" className="self-stretch p-0">
            {unitSelect}
          </InputGroupAddon>
        )}
      </InputGroup>
      {!field && status.kind === "invalid" && (
        <FieldHelp status={status} state={{ kind: "editable" }} />
      )}
    </div>
  );
}

export function parseNumber(
  text: string,
  { min, max, integer }: { min: number; max: number; integer: boolean },
): number | null {
  const trimmed = text.trim().replace(/_/g, "");
  if (trimmed === "") return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return null;
  if (integer && !Number.isInteger(n)) return null;
  if (n < min || n > max) return null;
  return n;
}

export function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

export function roundStep(n: number, step: number) {
  const decimals = (String(step).split(".")[1] ?? "").length;
  return Number(n.toFixed(decimals));
}
