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

const FIELD_BOX = "h-7 rounded-md bg-surface-2 text-13 text-foreground dark:bg-surface-2";
/** Editable fields get a 3:1 frame (line-control) so the control is findable without its label. */
const FIELD = `${FIELD_BOX} border-line-control hover:border-muted-foreground`;

/** Frame classes for read-only displays that sit in a form column next to inputs. */
export const fieldFrame = cn("flex items-center gap-1.5 border border-line-strong px-2", FIELD_BOX);

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  leading?: ReactNode;
  trailing?: ReactNode;
  mono?: boolean;
  /** field: form control · bare: no frame (command palette) · inline: title-sized, frame on hover/focus · compact: in-place rename on a canvas node. */
  appearance?: "field" | "bare" | "inline" | "compact";
  frameClassName?: string;
}

const frames = {
  field: FIELD,
  bare: "h-full border-0 bg-transparent text-15 dark:bg-transparent has-[[data-slot=input-group-control]:focus-visible]:ring-0",
  inline:
    "-ml-1.5 h-7 border-transparent bg-transparent text-15 font-medium hover:bg-hover dark:bg-transparent",
  compact:
    "-my-0.5 -ml-1 h-5 rounded-sm border-ring bg-surface-1 text-12 font-medium dark:bg-surface-1",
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
  { leading, trailing, mono = false, appearance = "field", className, frameClassName, ...rest },
  ref,
) {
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
      />
      {trailing && (
        <InputGroupAddon align="inline-end" className="py-0 pr-1">
          {trailing}
        </InputGroupAddon>
      )}
    </InputGroup>
  );
});

export interface NumberInputProps {
  value: number;
  onChange: (value: number) => void;
  /** Unit suffix: plain text (e.g. "m") or an element such as a units dropdown. */
  unit?: ReactNode;
  min?: number;
  max?: number;
  step?: number;
  /** Only whole numbers are accepted. */
  integer?: boolean;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "data-handle"?: string;
  className?: string;
}

/**
 * Numeric field with keyboard stepping (↑/↓, Shift = ×10) that commits on Enter or blur.
 * Out-of-range or non-numeric drafts are shown as invalid and never reach `onChange`.
 */
export function NumberInput({
  value,
  onChange,
  unit,
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY,
  step = 1,
  integer = false,
  disabled,
  id,
  className,
  ...aria
}: NumberInputProps) {
  const [draft, setDraft] = useState(() => String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);

  const parsed = parseNumber(draft, { min, max, integer });

  function commit() {
    if (parsed !== null && parsed !== value) onChange(parsed);
    if (parsed === null) setDraft(String(value));
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      commit();
      e.currentTarget.select();
    } else if (e.key === "Escape") {
      setDraft(String(value));
      e.currentTarget.blur();
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const dir = e.key === "ArrowUp" ? 1 : -1;
      const base = parsed ?? value;
      const next = clamp(roundStep(base + dir * step * (e.shiftKey ? 10 : 1), step), min, max);
      setDraft(String(next));
      onChange(next);
    }
  }

  return (
    <InputGroup className={cn(FIELD, className)}>
      <InputGroupInput
        {...(id ? { id } : {})}
        type="text"
        inputMode={integer ? "numeric" : "decimal"}
        role="spinbutton"
        aria-valuenow={value}
        aria-valuemin={Number.isFinite(min) ? min : undefined}
        aria-valuemax={Number.isFinite(max) ? max : undefined}
        aria-invalid={parsed === null}
        aria-label={aria["aria-label"]}
        data-handle={aria["data-handle"]}
        disabled={disabled}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => {
          setFocused(true);
          e.currentTarget.select();
        }}
        onBlur={() => {
          setFocused(false);
          commit();
        }}
        onKeyDown={onKeyDown}
        className="h-full px-2 font-mono text-12 tnum md:text-12"
      />
      {unit !== undefined && (
        <InputGroupAddon align="inline-end" className="py-0 pr-1.5 text-12 font-normal text-faint">
          {unit}
        </InputGroupAddon>
      )}
    </InputGroup>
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

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

function roundStep(n: number, step: number) {
  const decimals = (String(step).split(".")[1] ?? "").length;
  return Number(n.toFixed(decimals));
}
