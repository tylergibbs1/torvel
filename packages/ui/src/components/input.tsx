import { Input as InputPrimitive } from "@base-ui/react/input";
import type * as React from "react";
import { cn } from "#lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "h-8 w-full min-w-0 rounded-md border-0 bg-control shadow-field px-2.5 py-1 text-13 transition-colors file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-13 file:font-medium file:text-foreground placeholder:text-faint disabled:cursor-not-allowed disabled:text-faint aria-invalid:field-invalid",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
