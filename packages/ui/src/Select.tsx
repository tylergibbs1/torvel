import type { ReactNode } from "react";
import {
  SelectContent,
  SelectTrigger,
  SelectValue,
  Select as ShadSelect,
  SelectItem as ShadSelectItem,
} from "#components/select";
import { cn } from "#lib/utils";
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
  return (
    <ShadSelect
      value={value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next as T);
      }}
      disabled={disabled ?? false}
    >
      <SelectTrigger
        size="sm"
        aria-label={aria["aria-label"]}
        data-handle={aria["data-handle"]}
        className={cn(
          appearance === "field"
            ? "h-7 w-full rounded-md border-line bg-surface-2 pr-1.5 pl-2 text-13 hover:border-line-strong dark:bg-surface-2 dark:hover:bg-surface-2"
            : "h-7 gap-1.5 rounded-md border-transparent bg-transparent px-2 text-13 hover:bg-hover data-popup-open:bg-active dark:bg-transparent dark:hover:bg-hover",
          "[&>svg]:size-3.5 [&>svg]:text-faint",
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
