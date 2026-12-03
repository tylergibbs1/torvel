import type { ReactNode } from "react";
import { ToggleGroup, ToggleGroupItem } from "#components/toggle-group";
import { cn } from "#lib/utils";

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Accessible name when `label` is an icon. */
  ariaLabel?: string;
}

/** Mutually exclusive modes: shadcn ToggleGroup in single-select mode, never empty. */
export function SegmentedControl<T extends string>({
  value,
  onValueChange,
  options,
  "aria-label": label,
  "data-handle": handle,
  size = "md",
  className,
}: {
  value: T;
  onValueChange: (value: T) => void;
  options: readonly SegmentOption<T>[];
  "aria-label": string;
  "data-handle"?: string;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      data-handle={handle}
      value={[value]}
      onValueChange={(next: unknown[]) => {
        const picked = next.find((v): v is T => options.some((o) => o.value === v));
        if (picked !== undefined) onValueChange(picked);
      }}
      spacing={0}
      className={cn("gap-px rounded-md bg-surface-2 p-0.5 edge", className)}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          data-handle={`segment:${option.value}`}
          {...(option.ariaLabel ? { "aria-label": option.ariaLabel } : {})}
          className={cn(
            "min-w-0 rounded-sm font-medium tnum text-muted-foreground hover:bg-transparent hover:text-foreground aria-pressed:bg-surface-3 aria-pressed:text-foreground aria-pressed:edge-out-strong data-pressed:bg-surface-3 data-pressed:text-foreground",
            "[&_svg:not([class*='size-'])]:size-3.5",
            size === "sm" ? "h-5 px-1.5 text-11" : "h-6 px-2 text-12",
          )}
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
