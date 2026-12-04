import type { AboutPanelOptionsOptions } from "electron";

/** Where the repository's SECURITY.md and DISCLAIMER.md live. */
const PROJECT_URL = "https://github.com/tylergibbs1/torvel";

/**
 * The native About pane: version, licence and the two notices every user should see once,
 * that results need validating (DISCLAIMER.md) and where to report a vulnerability (SECURITY.md).
 */
export function aboutPanel(version: string, credits: string): AboutPanelOptionsOptions {
  return {
    applicationName: "Torvel",
    applicationVersion: version,
    copyright: "Apache-2.0",
    credits,
    website: PROJECT_URL,
  };
}
