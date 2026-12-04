import { z } from "zod";

/**
 * What the user is looking at in the GUI, published by the GUI so agents can
 * resolve "this" or "the selected one" without scraping the window.
 */
export const WorkspaceView = z.enum([
  "process",
  "layout",
  "3d",
  "dynamics",
  "experiments",
  "results",
]);
export const WorkspaceRunStatus = z.enum([
  "none",
  "starting",
  "ready",
  "running",
  "paused",
  "completed",
  "cancelled",
  "failed",
]);

export const WorkspaceState = z
  .object({
    view: WorkspaceView.describe("The workspace tab in front."),
    selection: z.array(z.string().max(128)).max(1000).describe("Selected object ids."),
    panels: z.array(z.string().max(64)).max(32).describe("Panels open (not collapsed)."),
    scenario: z.string().max(128).describe("Id of the scenario the GUI shows and runs."),
    run: z
      .object({
        status: WorkspaceRunStatus,
        /** Model time in seconds, null without a run. */
        time: z.number().nonnegative().nullable(),
      })
      .strict(),
  })
  .strict();
export type WorkspaceState = z.infer<typeof WorkspaceState>;

/** `workspace.get` output: null until a GUI has published its state. */
export const WorkspaceSnapshot = z
  .object({
    workspace: WorkspaceState.nullable(),
    updatedAt: z.string().nullable(),
  })
  .strict();
export type WorkspaceSnapshot = z.infer<typeof WorkspaceSnapshot>;
