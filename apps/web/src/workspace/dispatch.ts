import { isCommandId } from "./command-ids.ts";
import type { CommandSpec } from "./commands.tsx";

/**
 * Runs a workspace command by id the one way every surface does: shortcuts,
 * the palette's actions and the desktop menu. False when there is no such
 * command or it is disabled right now.
 */
export function runCommand(commands: readonly CommandSpec[], id: unknown): boolean {
  if (!isCommandId(id)) return false;
  const command = commands.find((c) => c.id === id);
  if (command === undefined || !command.enabled.ok) return false;
  command.run();
  return true;
}
