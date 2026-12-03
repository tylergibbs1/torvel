import { type ComponentProps, forwardRef } from "react";
import { Button as ShadButton } from "#components/button";
import { cn } from "#lib/utils";

/**
 * Clickable rows, tiles, chips, links and triggers: shadcn Button (ghost or link) restyled per
 * surface. App code never renders a raw <button>.
 */
export type PressableVariant = "row" | "tile" | "chip" | "link" | "trigger" | "field" | "bare";

const variants: Record<PressableVariant, string> = {
  row: "h-7 w-full justify-start gap-2.5 rounded-none px-3 text-left text-13 font-normal",
  tile: "group h-8 w-full justify-start gap-1.5 rounded-md px-1.5 text-12 font-normal text-muted-foreground hover:text-foreground",
  chip: "h-auto rounded-sm bg-surface-3 px-1.5 py-0.5 text-12 font-normal text-muted-foreground hover:bg-surface-3 hover:text-foreground",
  link: "h-auto justify-start truncate p-0 text-left font-normal text-muted-foreground hover:bg-transparent hover:text-primary",
  trigger:
    "h-7 gap-1.5 rounded-md px-2 text-12 font-normal text-muted-foreground hover:text-foreground data-popup-open:bg-accent",
  field:
    "h-7 justify-start gap-2 rounded-md border-input bg-surface-2 pr-1.5 pl-2 text-13 font-normal text-faint hover:bg-surface-2 hover:text-muted-foreground",
  bare: "h-auto rounded-none p-0 font-normal hover:bg-transparent",
};

export interface PressableProps extends Omit<ComponentProps<"button">, "ref"> {
  variant: PressableVariant;
}

export const Pressable = forwardRef<HTMLButtonElement, PressableProps>(function Pressable(
  { variant, className, type = "button", ...rest },
  ref,
) {
  return (
    <ShadButton
      ref={ref}
      type={type}
      variant={variant === "field" ? "outline" : "ghost"}
      className={cn("active:translate-y-0", variants[variant], className)}
      {...rest}
    />
  );
});
