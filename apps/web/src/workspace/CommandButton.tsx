import { Button, type ButtonProps, IconButton, Tooltip } from "@unbuilt/ui";
import type { ReactNode } from "react";
import type { CommandSpec } from "./commands.tsx";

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
  return (
    <Tooltip
      content={command.enabled.ok ? command.label : command.enabled.reason}
      {...(command.keys[0] ? { shortcut: command.keys[0] } : {})}
    >
      <IconButton
        size={size}
        label={command.label}
        icon={<Icon />}
        aria-disabled={disabled || undefined}
        data-handle={`toolbar:${command.id}`}
        onClick={() => {
          if (!disabled) command.run();
        }}
      />
    </Tooltip>
  );
}

export function CommandTextButton({
  command,
  children,
  ...rest
}: { command: CommandSpec; children: ReactNode } & Omit<ButtonProps, "onClick" | "children">) {
  const disabled = !command.enabled.ok;
  return (
    <Tooltip
      content={command.enabled.ok ? command.label : command.enabled.reason}
      {...(command.keys[0] ? { shortcut: command.keys[0] } : {})}
    >
      <Button
        aria-disabled={disabled || undefined}
        data-handle={`toolbar:${command.id}`}
        {...rest}
        onClick={() => {
          if (!disabled) command.run();
        }}
      >
        {children}
      </Button>
    </Tooltip>
  );
}
