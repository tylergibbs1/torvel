import type * as React from "react";
import { cn } from "#lib/utils";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-md border-0 bg-control shadow-field px-2.5 py-2 text-13 transition-colors placeholder:text-faint disabled:cursor-not-allowed disabled:text-faint aria-invalid:field-invalid",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
