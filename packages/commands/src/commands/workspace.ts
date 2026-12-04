import { z } from "zod";
import { defineCommand } from "../command.ts";
import { WorkspaceSnapshot, WorkspaceState } from "../workspace.ts";

export const workspaceGet = defineCommand({
  name: "workspace.get",
  title: "What the user sees",
  use: 'Use when the user says "this", "the selected one" or "what I am looking at", or before acting on the view they have open.',
  description:
    "The open GUI's current view (tab), selected object ids, open panels, active scenario and run state, and the selection with names. workspace is null when no GUI is connected. Read-only; it never changes the view.",
  scope: "read",
  ui: { label: "Workspace State", icon: "app-window" },
  input: {},
  output: WorkspaceSnapshot.extend({
    /** The selection with each object's name; null names an id the open model does not have. */
    selected: z.array(z.object({ id: z.string(), name: z.string().nullable() }).strict()),
  }).strict(),
  examples: [{ title: "Selection and view", input: {} }],
  handler: (_input, { session }) => {
    const objects = session.document?.files.project.model.objects ?? [];
    const names = new Map(objects.map((o) => [o.id as string, o.name]));
    const selection = session.workspace.workspace?.selection ?? [];
    return {
      ...session.workspace,
      selected: selection.map((id) => ({ id, name: names.get(id) ?? null })),
    };
  },
});

export const workspacePublish = defineCommand({
  name: "workspace.publish",
  title: "Publish workspace state",
  use: "Use from the GUI to tell agents what the user is looking at.",
  description:
    "Replaces the workspace state agents read with workspace.get. GUI only; the GUI calls it when the view, selection, panels, scenario or run state change.",
  scope: "read",
  actors: ["gui"],
  ui: { label: "Publish Workspace State", icon: "app-window" },
  input: { workspace: WorkspaceState },
  output: z.object({ updatedAt: z.string() }).strict(),
  examples: [
    {
      title: "Process view with one selection",
      input: {
        workspace: {
          view: "process",
          selection: ["proc_cutting"],
          panels: ["properties", "dock"],
          scenario: "baseline",
          run: { status: "none", time: null },
        },
      },
    },
  ],
  handler: (input, { session }) => {
    const updatedAt = new Date().toISOString();
    session.workspace = { workspace: input.workspace, updatedAt };
    return { updatedAt };
  },
});
