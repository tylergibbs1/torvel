import eclipse from "../../keymaps/eclipse.json" with { type: "json" };
import torvel from "../../keymaps/torvel.json" with { type: "json" };

import {
  COMMAND_IDS,
  type CommandId,
  isCommandId,
  type KeyScope,
  keyScopeOf,
} from "./command-ids.ts";
import { controlOwnsKey, scopesAt } from "./key-scope.ts";

export { COMMAND_IDS, type CommandId, isCommandId, type KeyScope, keyScopeOf };

/** Shipped keyboard profiles, in the order Settings lists them. */
export const KEYMAP_NAMES = ["torvel", "eclipse"] as const;
export type KeymapName = (typeof KEYMAP_NAMES)[number];

/** Profile ids that were renamed; a saved choice under the old id keeps working. */
const RENAMED_KEYMAPS: Readonly<Record<string, KeymapName>> = { anylogic: "eclipse" };

/** Reads a stored profile id at the boundary: renamed ids map forward, anything unknown is the default. */
export function parseKeymapName(raw: unknown): KeymapName {
  if (typeof raw !== "string") return "torvel";
  const name = RENAMED_KEYMAPS[raw] ?? raw;
  return (KEYMAP_NAMES as readonly string[]).includes(name) ? (name as KeymapName) : "torvel";
}
export type Keymap = Readonly<Partial<Record<CommandId, readonly string[]>>>;

/** Keys every profile must keep on their standard command; profiles cannot rebind them. */
export const RESERVED: Readonly<Record<string, CommandId>> = {
  Escape: "edit.deselect",
  Delete: "edit.delete",
  "Mod+Z": "edit.undo",
  "Mod+S": "project.save",
};

/**
 * Parses a keymap JSON object at the boundary. Throws on unknown ids, reserved-key misuse (in any
 * scope) or one key on two commands of the same scope.
 */
export function parseKeymap(raw: Record<string, unknown>): Keymap {
  const out: Partial<Record<CommandId, readonly string[]>> = {};
  const owner = new Map<`${KeyScope} ${string}`, CommandId>();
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
      const slot = `${keyScopeOf(id)} ${key}` as const;
      const prev = owner.get(slot);
      if (prev) throw new Error(`keymap: ${key} bound to both ${prev} and ${id}`);
      owner.set(slot, id);
    }
    out[id] = keys;
  }
  for (const [key, id] of Object.entries(RESERVED)) {
    if (!out[id]?.includes(key)) throw new Error(`keymap: reserved ${key} must stay on ${id}`);
  }
  return out;
}

export const KEYMAPS: Readonly<Record<KeymapName, Keymap>> = {
  torvel: parseKeymap(torvel),
  eclipse: parseKeymap(eclipse),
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

/** The command `key` runs with focus in `scopes`, innermost scope first (default: no scope). */
export function commandForKey(
  keymap: Keymap,
  key: string,
  scopes: readonly KeyScope[] = ["workspace"],
): CommandId | null {
  for (const scope of scopes)
    for (const id of COMMAND_IDS)
      if (keyScopeOf(id) === scope && keymap[id]?.includes(key)) return id;
  return null;
}

/**
 * The command a key press at `target` runs, or null. A focused control (a tab, a tree row, a
 * list option, a button) keeps the keys it handles itself in every scope, so an arrow that moves
 * through a list never also nudges the selected equipment.
 */
export function commandAt(
  keymap: Keymap,
  key: string,
  target: EventTarget | null,
): CommandId | null {
  if (controlOwnsKey(target, key)) return null;
  return commandForKey(keymap, key, scopesAt(target));
}
