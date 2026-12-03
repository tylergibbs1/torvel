/** The desktop shell's native actions, when the app runs inside it. */
export interface DesktopActions {
  /** Native folder picker for saving the project to a new folder; null when cancelled. */
  saveProjectDir(): Promise<string | null>;
  /** Shows a file or folder in Finder / Explorer. */
  revealInFolder(path: string): Promise<void>;
  /** Native menu picks, as raw command ids. Returns an unsubscribe function. */
  onCommand(listener: (commandId: string) => void): () => void;
}

const isFn = (v: unknown): v is (...args: never[]) => unknown => typeof v === "function";

/** `window.unbuilt` checked at the boundary; null in a plain browser. */
export function desktopActions(
  host: { readonly unbuilt?: unknown } = globalThis as { readonly unbuilt?: unknown },
): DesktopActions | null {
  const b = host.unbuilt;
  if (typeof b !== "object" || b === null) return null;
  const { saveProjectDir, revealInFolder, onCommand } = b as Record<string, unknown>;
  if (!isFn(saveProjectDir) || !isFn(revealInFolder) || !isFn(onCommand)) return null;
  return b as DesktopActions;
}
