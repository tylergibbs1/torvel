import { type ComponentProps, forwardRef, type ReactNode } from "react";
import { Button as ShadButton } from "#components/button";
import { cn } from "#lib/utils";

/** Kit button: shadcn Button with Unbuilt's variant names and the 24/28/32 px control heights. */
export type ButtonVariant = "primary" | "run" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

const VARIANT = {
  primary: "default",
  run: "run",
  secondary: "outline",
  ghost: "ghost",
  danger: "destructive",
} as const satisfies Record<ButtonVariant, ComponentProps<typeof ShadButton>["variant"]>;

const SIZE: Record<ButtonSize, string> = {
  sm: "h-6 gap-1 rounded-md px-2 text-12 [&_svg:not([class*='size-'])]:size-3.5",
  md: "h-7 gap-1.5 rounded-md px-2.5 text-13",
  lg: "h-8 gap-1.5 rounded-md px-3 text-13",
};

const ICON_SIZE: Record<ButtonSize, string> = {
  sm: "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3.5",
  md: "size-7 rounded-md",
  lg: "size-8 rounded-md",
};

/** Disabled-with-reason controls use aria-disabled so they stay hoverable for the tooltip. */
const ARIA_DISABLED =
  "aria-disabled:cursor-not-allowed aria-disabled:opacity-45 aria-disabled:active:translate-y-0";

export interface ButtonProps extends Omit<ComponentProps<"button">, "ref"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", className, type = "button", ...rest },
  ref,
) {
  return (
    <ShadButton
      ref={ref}
      type={type}
      variant={VARIANT[variant]}
      className={cn(SIZE[size], ARIA_DISABLED, className)}
      {...rest}
    />
  );
});

export interface IconButtonProps extends Omit<ComponentProps<"button">, "children" | "ref"> {
  /** Accessible name. Required: an icon alone has no text for assistive tech. */
  label: string;
  icon: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, variant = "ghost", size = "md", className, type = "button", ...rest },
  ref,
) {
  return (
    <ShadButton
      ref={ref}
      type={type}
      aria-label={label}
      variant={VARIANT[variant]}
      size="icon"
      className={cn(
        ICON_SIZE[size],
        variant === "ghost" && "text-muted-foreground",
        ARIA_DISABLED,
        className,
      )}
      {...rest}
    >
      {icon}
    </ShadButton>
  );
});
