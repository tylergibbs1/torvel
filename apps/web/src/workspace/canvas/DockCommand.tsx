import { DockButton } from "@unbuilt/ui";
import type { CommandSpec } from "../commands.tsx";
import type { CommandId } from "../keymap.ts";

/** A command from the shared list as a 28px round dock button. */
export function DockCommand({
  commands,
  id,
  active,
}: {
  commands: readonly CommandSpec[];
  id: CommandId;
  active?: boolean;
}) {
  const c = commands.find((x) => x.id === id);
  if (!c) return null;
  const Icon = c.icon;
  return (
    <DockButton
      label={c.label}
      icon={<Icon />}
      active={active}
      data-handle={`dock:${c.id}`}
      {...(c.keys[0] ? { shortcut: c.keys[0] } : {})}
      {...(c.enabled.ok ? {} : { disabledReason: c.enabled.reason })}
      onClick={() => c.run()}
    />
  );
}
