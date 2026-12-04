import type { CommandId } from "../workspace/command-ids.ts";

/** The desktop shell's native actions, when the app runs inside it. */
export interface DesktopActions {
  /** Native folder picker for saving the project to a new folder; null when cancelled. */
  saveProjectDir(): Promise<string | null>;
  /** Shows a file or folder in Finder / Explorer. */
  revealInFolder(path: string): Promise<void>;
  /** Native menu picks, as raw command ids. Returns an unsubscribe function. */
  onCommand(listener: (commandId: string) => void): () => void;
}

/** One native menu item's live state: its label now, the active profile's keys, enabled, checked. */
export interface MenuItemState {
  readonly id: CommandId;
  readonly label: string;
  readonly keys: readonly string[];
  readonly enabled: boolean;
  readonly checked: boolean;
}

export type WindowPlatform = "mac" | "windows" | "linux";

/** The native window around the page (`window.torvel.window`). */
export interface DesktopWindow {
  readonly platform: WindowPlatform;
  /** Calls `listener` now with the current state, then on every change. */
  onFullscreenChange(listener: (fullscreen: boolean) => void): () => void;
  /** Paints the window background and native controls in the app's theme. */
  setTheme(theme: "dark" | "light"): void;
}

type Host = { readonly torvel?: unknown };
const globalHost = globalThis as Host;

const isFn = (v: unknown): v is (...args: never[]) => unknown => typeof v === "function";
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** `window.torvel` checked at the boundary; null in a plain browser. */
export function desktopActions(host: Host = globalHost): DesktopActions | null {
  const b = host.torvel;
  if (!isRecord(b)) return null;
  const { saveProjectDir, revealInFolder, onCommand } = b;
  if (!isFn(saveProjectDir) || !isFn(revealInFolder) || !isFn(onCommand)) return null;
  return b as unknown as DesktopActions;
}

/** The native menu's live-state sink; null in a plain browser. */
export function desktopMenu(
  host: Host = globalHost,
): { setMenuState(items: readonly MenuItemState[]): void } | null {
  const b = host.torvel;
  if (!isRecord(b) || !isFn(b.setMenuState)) return null;
  const set = b.setMenuState as (items: readonly MenuItemState[]) => void;
  return { setMenuState: (items) => set(items) };
}

const PLATFORMS: readonly WindowPlatform[] = ["mac", "windows", "linux"];

/** `window.torvel.window`; null in a plain browser, where the page draws no title bar insets. */
export function desktopWindow(host: Host = globalHost): DesktopWindow | null {
  const b = host.torvel;
  if (!isRecord(b) || !isRecord(b.window)) return null;
  const w = b.window;
  const platform = PLATFORMS.find((p) => p === w.platform);
  if (platform === undefined || !isFn(w.onFullscreenChange) || !isFn(w.setTheme)) return null;
  return w as unknown as DesktopWindow;
}
