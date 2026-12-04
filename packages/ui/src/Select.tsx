import type { ReactNode } from "react";
import {
  SelectContent,
  SelectTrigger,
  SelectValue,
  Select as ShadSelect,
  SelectItem as ShadSelectItem,
} from "#components/select";
import { cn } from "#lib/utils";
import { useScopeReason } from "./edit-scope.ts";
import { useFieldControl } from "./Field.tsx";

export interface SelectItem<T extends string> {
  value: T;
  label: string;
  hint?: ReactNode;
  icon?: ReactNode;
}

export interface SelectProps<T extends string> {
  value: T;
  onValueChange: (value: T) => void;
  items: readonly SelectItem<T>[];
  "aria-label": string;
  /** Visual weight: a bordered form field, or a borderless toolbar/inline trigger. */
  appearance?: "field" | "ghost";
  className?: string;
  popupClassName?: string;
  disabled?: boolean;
  leading?: ReactNode;
  /** Shown when no item matches `value`. */
  placeholder?: string;
  "data-handle"?: string;
}

/** shadcn Select driven by a typed item list. */
export function Select<T extends string>({
  value,
  onValueChange,
  items,
  appearance = "field",
  className,
  popupClassName,
  disabled,
  leading,
  placeholder,
  ...aria
}: SelectProps<T>) {
  const current = items.find((i) => i.value === value);
  const field = useFieldControl();
  const scoped = useScopeReason();
  const inField = field !== null && appearance === "field";
  return (
    <ShadSelect
      value={value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next as T);
      }}
      disabled={disabled ?? ((inField && field.state.kind === "disabled") || scoped !== null)}
    >
      <SelectTrigger
        size="sm"
        {...(inField ? { id: field.controlId, "aria-describedby": field.helpId } : {})}
        aria-label={aria["aria-label"]}
        data-handle={aria["data-handle"]}
        className={cn(
          appearance === "field"
            ? "h-7 w-full pr-1.5 pl-2 text-13 shadow-field"
            : "h-7 gap-1.5 bg-transparent px-2 text-13 shadow-none hover:bg-hover data-popup-open:bg-active",
          "[&>svg]:text-muted-foreground",
          className,
        )}
      >
        {leading}
        <SelectValue
          className="min-w-0 flex-1 truncate text-left"
          {...(current ? { title: current.label } : {})}
        >
          {current?.label ?? placeholder ?? value}
        </SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} className={cn("min-w-40", popupClassName)}>
        {items.map((item) => (
          <ShadSelectItem key={item.value} value={item.value} className="h-7 text-13">
            <span className="flex min-w-0 flex-1 items-center gap-2 truncate" title={item.label}>
              {item.icon}
              {item.label}
            </span>
            {item.hint !== undefined && (
              <span className="ms-3 shrink-0 text-12 text-faint tnum">{item.hint}</span>
            )}
          </ShadSelectItem>
        ))}
      </SelectContent>
    </ShadSelect>
  );
}

/**
 * A selectable unit as the trailing segment of a field: full field height, at least 40 px, a
 * hairline before it and a 12 px chevron. Pass it as `unitSelect` to Input or NumberInput.
 */
export function UnitSelect<T extends string>({
  value,
  onValueChange,
  units,
  "aria-label": label,
}: {
  value: T;
  onValueChange: (value: T) => void;
  units: readonly T[];
  "aria-label": string;
}) {
  return (
    <ShadSelect
      value={value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next as T);
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={label}
        data-slot="unit-select"
        className="h-full min-w-10 gap-1 rounded-none rounded-r-md border-0 bg-transparent px-2 font-mono text-12 text-muted-foreground hairline-l hover:bg-hover hover:text-foreground data-popup-open:bg-active [&>svg]:size-3 [&>svg]:text-faint"
      >
        <SelectValue>{value}</SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} className="min-w-20">
        {units.map((u) => (
          <ShadSelectItem key={u} value={u} className="h-7 font-mono text-12">
            {u}
          </ShadSelectItem>
        ))}
      </SelectContent>
    </ShadSelect>
  );
}
