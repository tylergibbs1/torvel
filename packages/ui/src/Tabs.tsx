import type { ReactNode } from "react";
import {
  Tabs as ShadTabs,
  TabsList as ShadTabsList,
  TabsContent,
  TabsTrigger,
} from "#components/tabs";
import { cn } from "#lib/utils";

/** shadcn Tabs (line variant) with a typed value and Unbuilt's dense sizing. */
export interface TabsProps<T extends string> {
  value: T;
  onValueChange: (value: T) => void;
  children: ReactNode;
  className?: string;
}

export function Tabs<T extends string>({
  value,
  onValueChange,
  children,
  className,
}: TabsProps<T>) {
  return (
    <ShadTabs
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      className={cn("flex min-h-0 flex-col gap-0", className)}
    >
      {children}
    </ShadTabs>
  );
}

export function TabsList({
  children,
  className,
  "aria-label": label,
}: {
  children: ReactNode;
  className?: string;
  "aria-label": string;
}) {
  return (
    <ShadTabsList variant="line" aria-label={label} className={cn("h-full gap-1 p-0", className)}>
      {children}
    </ShadTabsList>
  );
}

export function Tab({
  value,
  children,
  className,
}: {
  value: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <TabsTrigger
      value={value}
      data-handle={`tab:${value}`}
      className={cn(
        "h-full flex-none rounded-none px-2 text-13 font-normal after:bg-primary group-data-horizontal/tabs:after:bottom-0 group-data-horizontal/tabs:after:h-px",
        "[&_svg:not([class*='size-'])]:size-3.5 [&_svg]:text-faint data-active:[&_svg]:text-muted-foreground",
        className,
      )}
    >
      {children}
    </TabsTrigger>
  );
}

export function TabPanel({
  value,
  children,
  className,
  keepMounted = false,
}: {
  value: string;
  children: ReactNode;
  className?: string;
  keepMounted?: boolean;
}) {
  return (
    <TabsContent
      value={value}
      keepMounted={keepMounted}
      className={cn("min-h-0 flex-1 outline-none", className)}
    >
      {children}
    </TabsContent>
  );
}
