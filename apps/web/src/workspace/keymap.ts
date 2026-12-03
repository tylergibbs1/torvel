import anylogic from "../../keymaps/anylogic.json" with { type: "json" };
import unbuilt from "../../keymaps/unbuilt.json" with { type: "json" };

import { COMMAND_IDS, type CommandId, isCommandId } from "./command-ids.ts";

export { COMMAND_IDS, type CommandId, isCommandId };

export type KeymapName = "unbuilt" | "anylogic";
export type Keymap = Readonly<Partial<Record<CommandId, readonly string[]>>>;

/** Keys every profile must keep on their standard command; profiles cannot rebind them. */
export const RESERVED: Readonly<Record<string, CommandId>> = {
  Escape: "edit.deselect",
  Delete: "edit.delete",
  "Mod+Z": "edit.undo",
  "Mod+S": "project.save",
};

/** Parses a keymap JSON object at the boundary. Throws on unknown ids or reserved-key misuse. */
export function parseKeymap(raw: Record<string, unknown>): Keymap {
  const out: Partial<Record<CommandId, readonly string[]>> = {};
  const owner = new Map<string, CommandId>();
  for (const [id, value] of Object.entries(raw)) {
    if (id.startsWith("_")) continue;
    if (!isCommandId(id)) throw new Error(`keymap: unknown command id "${id}"`);
    const keys =
      typeof value === "string"
        ? [value]
        : Array.isArray(value)
          ? value.filter((v): v is string => typeof v === "string")
          : [];
    for (const key of keys) {
      const reserved = RESERVED[key];
      if (reserved && reserved !== id)
        throw new Error(`keymap: ${key} is reserved for ${reserved}`);
      const prev = owner.get(key);
      if (prev) throw new Error(`keymap: ${key} bound to both ${prev} and ${id}`);
      owner.set(key, id);
    }
    out[id] = keys;
  }
  for (const [key, id] of Object.entries(RESERVED)) {
    if (!out[id]?.includes(key)) throw new Error(`keymap: reserved ${key} must stay on ${id}`);
  }
  return out;
}

export const KEYMAPS: Readonly<Record<KeymapName, Keymap>> = {
  unbuilt: parseKeymap(unbuilt),
  anylogic: parseKeymap(anylogic),
};

/** Normalizes a keyboard event to the keymap notation, e.g. "Mod+Shift+Z", "F5", "?". */
export function eventToKey(
  e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): string {
  const named = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  const parts: string[] = [];
  if (e.metaKey || e.ctrlKey) parts.push("Mod");
  if (e.altKey) parts.push("Alt");
  // Shift is part of printable symbols like "?"; only record it for letters and named keys.
  if (e.shiftKey && (e.key.length > 1 || /[a-z]/i.test(e.key))) parts.push("Shift");
  parts.push(named === " " ? "Space" : named);
  return parts.join("+");
}

export function commandForKey(keymap: Keymap, key: string): CommandId | null {
  for (const id of COMMAND_IDS) if (keymap[id]?.includes(key)) return id;
  return null;
}
