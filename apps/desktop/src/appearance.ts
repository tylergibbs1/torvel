import { z } from "zod";
import { colors, controlHeight } from "../../../packages/ui/src/tokens.ts";
import type { AppTheme } from "./bridge.ts";

export const ThemeArg = z.enum(["dark", "light"]);

/** The theme saved by the renderer last time, parsed at the boundary. */
export function parseSavedTheme(json: string | null): AppTheme | null {
  if (json === null) return null;
  try {
    const parsed = z.object({ theme: ThemeArg }).safeParse(JSON.parse(json));
    return parsed.success ? parsed.data.theme : null;
  } catch {
    return null;
  }
}

/** Saved theme first; before the app ever reported one, the system's (as the renderer's default). */
export function resolveTheme(saved: AppTheme | null, systemDark: boolean): AppTheme {
  return saved ?? (systemDark ? "dark" : "light");
}

/** Window colours straight from the design tokens, so the first frame already matches the app. */
export function windowColors(theme: AppTheme): { background: string; symbol: string } {
  return { background: colors[theme].canvas, symbol: colors[theme].text };
}

/** The web toolbar is the title bar, so the native overlay is exactly as tall. */
export const TITLEBAR_HEIGHT = controlHeight.toolbar;
