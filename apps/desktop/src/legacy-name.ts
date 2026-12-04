import { existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";

/** Where the app kept its data while it was called Unbuilt: packaged, then development builds. */
const LEGACY_FOLDERS = ["Unbuilt", join("@unbuilt", "desktop")];

/**
 * Moves the old app-data folder to `current` when `current` doesn't exist yet. Returns the folder
 * it moved, or null. Runs before the app is ready, so nothing has written to `current` yet.
 */
export function moveLegacyUserData(appData: string, current: string): string | null {
  if (existsSync(current)) return null;
  const legacy = LEGACY_FOLDERS.map((f) => join(appData, f)).find((p) => existsSync(p));
  if (legacy === undefined) return null;
  mkdirSync(dirname(current), { recursive: true });
  renameSync(legacy, current);
  return legacy;
}
