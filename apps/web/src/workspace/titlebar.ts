import { useSyncExternalStore } from "react";
import { type DesktopWindow, desktopWindow, type WindowPlatform } from "../data/desktop.ts";
import type { Theme } from "../state/ui-store.ts";

/** What the toolbar, acting as the window's title bar, must leave room for. */
export type TitlebarInset = "none" | "traffic-lights" | "caption-buttons";

/**
 * macOS draws its traffic lights over the toolbar's start, except in fullscreen where they
 * hide; Windows and Linux draw caption buttons over its end. A plain browser draws nothing.
 */
export function titlebarInset(platform: WindowPlatform | null, fullscreen: boolean): TitlebarInset {
  if (platform === null) return "none";
  if (platform === "mac") return fullscreen ? "none" : "traffic-lights";
  return "caption-buttons";
}

/**
 * The toolbar's inline padding for each inset. Traffic lights take 88 px before the logo
 * (14 px margin, three lights as wide as macOS 26 draws them, 16 px air).
 */
export const INSET_PADDING: Readonly<Record<TitlebarInset, string>> = {
  none: "ps-3 pe-2",
  "traffic-lights": "ps-22 pe-2",
  "caption-buttons": "ps-3 titlebar-overlay-end",
};

const native: DesktopWindow | null = desktopWindow();
let fullscreen = false;

function subscribeFullscreen(onChange: () => void): () => void {
  if (native === null) return () => {};
  return native.onFullscreenChange((next) => {
    fullscreen = next;
    onChange();
  });
}

export function useTitlebarInset(): TitlebarInset {
  const read = () => fullscreen;
  const isFullscreen = useSyncExternalStore(subscribeFullscreen, read, read);
  return titlebarInset(native?.platform ?? null, isFullscreen);
}

/** Native window background and controls follow the app's theme, not the OS's. */
export function syncNativeTheme(theme: Theme): void {
  native?.setTheme(theme);
}
