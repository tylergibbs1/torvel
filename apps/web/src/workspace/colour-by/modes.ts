/**
 * What the canvases can colour objects by. One encoding at a time; "auto" follows the run
 * (state while a run is live, clay otherwise). The choice only changes how things are drawn,
 * never what the simulation computes.
 */
export const COLOUR_MODES = [
  "none",
  "state",
  "utilization",
  "wip",
  "constraint",
  "flow",
  "diff",
] as const;
export type ColourMode = (typeof COLOUR_MODES)[number];
export type ColourChoice = "auto" | ColourMode;
export const COLOUR_CHOICES: readonly ColourChoice[] = ["auto", ...COLOUR_MODES];

export function isColourChoice(v: unknown): v is ColourChoice {
  return typeof v === "string" && (COLOUR_CHOICES as readonly string[]).includes(v);
}

/** The encoding actually drawn for a choice. */
export function resolveMode(choice: ColourChoice, runLive: boolean): ColourMode {
  if (choice === "auto") return runLive ? "state" : "none";
  return choice;
}
