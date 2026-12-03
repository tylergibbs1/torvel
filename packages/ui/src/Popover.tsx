import type { ReactElement, ReactNode } from "react";
import {
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
  Popover as ShadPopover,
} from "#components/popover";
import { cn } from "#lib/utils";

export interface PopoverProps {
  trigger: ReactElement;
  children: ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  className?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** shadcn Popover with the trigger passed as an element. */
export function Popover({
  trigger,
  children,
  side = "bottom",
  align = "center",
  className,
  open,
  onOpenChange,
}: PopoverProps) {
  return (
    <ShadPopover
      {...(open !== undefined ? { open } : {})}
      {...(onOpenChange ? { onOpenChange: (o: boolean) => onOpenChange(o) } : {})}
    >
      <PopoverTrigger render={trigger} />
      <PopoverContent
        side={side}
        align={align}
        sideOffset={6}
        className={cn("w-auto p-3 text-13 shadow-float", className)}
      >
        {children}
      </PopoverContent>
    </ShadPopover>
  );
}

export { PopoverDescription, PopoverTitle };
