import { type ComponentProps, forwardRef, type ReactElement, type ReactNode } from "react";
import { Button as ShadButton } from "#components/button";
import { cn } from "#lib/utils";
import { useScopeReason } from "./edit-scope.ts";
import { Tooltip } from "./Tooltip.tsx";

/** Kit button: shadcn Button with Torvel's variant names and the 24/28/32 px control heights. */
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

/**
 * One disabled look for `disabled` and `aria-disabled` alike: half opacity, no press. A control
 * disabled for a reason stays focusable (aria-disabled), so keyboard users reach the reason too.
 */
const ARIA_DISABLED =
  "aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:active:translate-y-0";

interface DisabledReason {
  /**
   * Why the control is unavailable. Sets aria-disabled (it stays in the tab order), shows the
   * reason as its tooltip and description, and swallows clicks. Prefer it to `disabled`, which
   * hides the control from the keyboard and says nothing.
   */
  disabledReason?: string | undefined;
}

/** Wraps a control disabled for a reason in its tooltip; passes others through. */
function withReason(reason: string | undefined, control: ReactNode) {
  if (reason === undefined) return control;
  return <Tooltip content={reason}>{control as ReactElement}</Tooltip>;
}

const reasonProps = (reason: string | undefined, onClick: ButtonProps["onClick"]) =>
  reason === undefined
    ? { onClick }
    : { "aria-disabled": true as const, "aria-description": reason, onClick: undefined };

export interface ButtonProps extends Omit<ComponentProps<"button">, "ref">, DisabledReason {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "secondary",
    size = "md",
    className,
    type = "button",
    disabledReason: own,
    onClick,
    ...rest
  },
  ref,
) {
  const scoped = useScopeReason();
  const disabledReason = own ?? scoped ?? undefined;
  return withReason(
    disabledReason,
    <ShadButton
      ref={ref}
      type={type}
      variant={VARIANT[variant]}
      className={cn(SIZE[size], ARIA_DISABLED, className)}
      {...rest}
      {...reasonProps(disabledReason, onClick)}
    />,
  );
});

export interface IconButtonProps
  extends Omit<ComponentProps<"button">, "children" | "ref">,
    DisabledReason {
  /** Accessible name. Required: an icon alone has no text for assistive tech. */
  label: string;
  icon: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    label,
    icon,
    variant = "ghost",
    size = "md",
    className,
    type = "button",
    disabledReason: own,
    onClick,
    ...rest
  },
  ref,
) {
  const scoped = useScopeReason();
  const disabledReason = own ?? scoped ?? undefined;
  return withReason(
    disabledReason,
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
      {...reasonProps(disabledReason, onClick)}
    >
      {icon}
    </ShadButton>,
  );
});
