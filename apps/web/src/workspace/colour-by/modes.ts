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

/** Every canvas that draws a colour field; each keeps its own choice. */
export const COLOUR_CANVASES = ["plan", "scene", "process"] as const;
export type ColourCanvas = (typeof COLOUR_CANVASES)[number];

export function isColourChoice(v: unknown): v is ColourChoice {
  return typeof v === "string" && (COLOUR_CHOICES as readonly string[]).includes(v);
}

/** The encoding actually drawn for a choice. */
export function resolveMode(choice: ColourChoice, runLive: boolean): ColourMode {
  if (choice === "auto") return runLive ? "state" : "none";
  return choice;
}

/**
 * A canvas's choice. In split view the plan and the scene share one dock and one legend, so the
 * plan follows the scene's choice.
 */
export function choiceFor(
  canvas: ColourCanvas,
  by: Readonly<Record<ColourCanvas, ColourChoice>>,
  split: boolean,
): ColourChoice {
  return by[canvas === "plan" && split ? "scene" : canvas];
}
