import type { ReactNode } from "react";
import { ToggleGroup, ToggleGroupItem } from "#components/toggle-group";
import { cn } from "#lib/utils";
import { useScopeReason } from "./edit-scope.ts";
import { useFieldControl } from "./Field.tsx";

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Accessible name when `label` is an icon. */
  ariaLabel?: string;
}

/**
 * Mutually exclusive modes: shadcn ToggleGroup in single-select mode, never empty. Graphite look:
 * the chosen segment is a `selected` surface lifted (shadow-selected) off a `raised` track.
 */
export function SegmentedControl<T extends string>({
  value,
  onValueChange,
  options,
  "aria-label": label,
  "data-handle": handle,
  size = "md",
  fill = false,
  disabled,
  className,
}: {
  value: T;
  onValueChange: (value: T) => void;
  options: readonly SegmentOption<T>[];
  "aria-label": string;
  "data-handle"?: string;
  size?: "sm" | "md";
  /** Segments share the full width (form rows). */
  fill?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const field = useFieldControl();
  const scoped = useScopeReason();
  return (
    <ToggleGroup
      disabled={disabled ?? (field?.state.kind === "disabled" || scoped !== null)}
      {...(field ? { "aria-describedby": field.helpId } : {})}
      aria-label={label}
      data-handle={handle}
      value={[value]}
      onValueChange={(next: unknown[]) => {
        const picked = next.find((v): v is T => options.some((o) => o.value === v));
        if (picked !== undefined) onValueChange(picked);
      }}
      spacing={0.5}
      className={cn("rounded-md bg-raised p-0.5", fill && "flex w-full", className)}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          data-handle={`segment:${option.value}`}
          {...(option.ariaLabel ? { "aria-label": option.ariaLabel } : {})}
          className={cn(
            "min-w-0 rounded-sm font-medium tnum text-muted-foreground transition-[color,background-color,box-shadow] duration-200 ease-out hover:bg-transparent hover:text-foreground aria-pressed:bg-selected aria-pressed:text-foreground aria-pressed:shadow-selected aria-pressed:hover:bg-selected",
            "[&_svg:not([class*='size-'])]:size-3.5",
            fill && "flex-1",
            size === "sm" ? "h-5 px-1.5 text-11" : "h-6 px-2 text-12",
          )}
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
