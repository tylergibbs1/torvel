import { Button, type ButtonProps, IconButton, Tooltip } from "@torvel/ui";
import { type ReactNode, useId } from "react";
import type { CommandSpec } from "./commands.tsx";

/**
 * Why a command is disabled, for assistive tech as well as the tooltip: the reason sits in a
 * visually hidden element the button names in `aria-describedby`, so screen readers and OS
 * accessibility clients read it without hovering.
 */
function useDisabledReason(command: CommandSpec): {
  describedBy: { "aria-describedby"?: string };
  reason: ReactNode;
} {
  const id = useId();
  if (command.enabled.ok) return { describedBy: {}, reason: null };
  return {
    describedBy: { "aria-describedby": id },
    reason: (
      <span id={id} className="sr-only">
        {command.enabled.reason}
      </span>
    ),
  };
}

/** The tooltip: why it is disabled, or its label with the help text toolbar commands carry. */
function tooltipContent(command: CommandSpec): ReactNode {
  if (!command.enabled.ok) return command.enabled.reason;
  const help = command.toolbar?.help;
  if (help === undefined) return command.label;
  return (
    <span className="flex max-w-64 flex-col gap-0.5">
      <span className="font-medium">{command.label}</span>
      <span className="text-muted-foreground">{help}</span>
    </span>
  );
}

/** Renders a command as an icon button. Disabled commands stay hoverable and explain why. */
export function CommandIconButton({
  command,
  size = "md",
}: {
  command: CommandSpec;
  size?: "sm" | "md";
}) {
  const Icon = command.icon;
  const disabled = !command.enabled.ok;
  const { describedBy, reason } = useDisabledReason(command);
  return (
    <>
      <Tooltip
        content={tooltipContent(command)}
        {...(command.keys[0] ? { shortcut: command.keys[0] } : {})}
      >
        <IconButton
          size={size}
          label={command.label}
          icon={<Icon />}
          aria-disabled={disabled || undefined}
          {...describedBy}
          data-handle={`toolbar:${command.id}`}
          onClick={() => {
            if (!disabled) command.run();
          }}
        />
      </Tooltip>
      {reason}
    </>
  );
}

export function CommandTextButton({
  command,
  children,
  ...rest
}: { command: CommandSpec; children: ReactNode } & Omit<ButtonProps, "onClick" | "children">) {
  const disabled = !command.enabled.ok;
  const { describedBy, reason } = useDisabledReason(command);
  return (
    <>
      <Tooltip
        content={tooltipContent(command)}
        {...(command.keys[0] ? { shortcut: command.keys[0] } : {})}
      >
        <Button
          aria-disabled={disabled || undefined}
          {...describedBy}
          data-handle={`toolbar:${command.id}`}
          {...rest}
          onClick={() => {
            if (!disabled) command.run();
          }}
        >
          {children}
        </Button>
      </Tooltip>
      {reason}
    </>
  );
}
