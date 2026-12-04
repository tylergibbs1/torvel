import { TorvelError } from "@torvel/contracts";
import { z } from "zod";
import {
  type CommandContext,
  defineCommand,
  defineEdit,
  type Enabled,
  needsProject,
} from "../command.ts";
import { SemanticDiff } from "../diff.ts";
import { HistoryStepView } from "../history.ts";
import { revertDiff } from "../revert.ts";
import type { Session } from "../session.ts";

const Travelled = z.object({ revision: z.number().int(), diff: SemanticDiff }).strict();

const canTravel =
  (direction: "undo" | "redo") =>
  (session: Session): Enabled => {
    const project = needsProject(session);
    if (!project.ok) return project;
    const can = direction === "undo" ? session.history.canUndo : session.history.canRedo;
    return can
      ? project
      : { ok: false, code: "command_disabled", reason: `Nothing to ${direction}` };
  };

const travel = (direction: "undo" | "redo", ctx: CommandContext) => {
  const done = ctx.travel(direction);
  if (done === null) throw new Error(`history.${direction} found nothing to ${direction}`);
  return done;
};

export const historyUndo = defineEdit({
  name: "history.undo",
  title: "Undo",
  use: "Use when the last change (yours or the user's) should be reverted.",
  destructive: true,
  description:
    "Reverts the latest transaction (one model.apply batch, scenario change, ...) exactly. Returns the diff it applied.",
  ui: { label: "Undo", icon: "undo-2", toolbar: { group: "history", order: 1 }, key: "Mod+Z" },
  enabled: canTravel("undo"),
  input: {},
  output: Travelled,
  examples: [{ title: "Undo the last change", input: { expectedRevision: 3 } }],
  handler: (_input, ctx) => travel("undo", ctx),
});

export const historyRedo = defineEdit({
  name: "history.redo",
  title: "Redo",
  use: "Use right after history.undo to re-apply the step it reverted.",
  destructive: true,
  description: "Re-applies the most recently undone transaction.",
  ui: {
    label: "Redo",
    icon: "redo-2",
    toolbar: { group: "history", order: 2 },
    key: "Mod+Shift+Z",
  },
  enabled: canTravel("redo"),
  input: {},
  output: Travelled,
  examples: [{ title: "Redo", input: { expectedRevision: 4 } }],
  handler: (_input, ctx) => travel("redo", ctx),
});

export const historyRevert = defineEdit({
  name: "history.revert",
  title: "Revert transaction",
  use: "Use to undo one specific earlier transaction (an agent's edit, say) without undoing what came after it.",
  destructive: true,
  description:
    "Reverts the transaction that produced `revision` as a new undoable transaction, keeping every later change. Fails with conflict when a later transaction changed one of the same items; undo that one first.",
  ui: { label: "Revert Transaction", icon: "undo-dot" },
  input: { revision: z.number().int().positive().describe("Revision the transaction produced.") },
  output: Travelled,
  examples: [
    { title: "Revert the agent's edit at r12", input: { revision: 12, expectedRevision: 14 } },
  ],
  handler: (input, ctx) => {
    const step = ctx.session.history.stepAt(input.revision);
    if (step === null) {
      throw new TorvelError(
        "not_found",
        `No undoable transaction produced revision ${input.revision}; it may already be undone or too old.`,
      );
    }
    return ctx.commit(revertDiff(ctx.session.requireDoc().files, step.diff));
  },
});

export const historyList = defineCommand({
  name: "history.list",
  title: "List history",
  use: "Use to see recent undoable steps and who made them before undoing or redoing.",
  description:
    "Undo and redo stacks, newest first: each step with the revision it produced (pass it to history.revert), the command, who made it and a summary.",
  scope: "read",
  ui: { label: "History", icon: "history" },
  enabled: needsProject,
  input: {},
  output: z
    .object({
      revision: z.number().int(),
      undo: z.array(HistoryStepView),
      redo: z.array(HistoryStepView),
    })
    .strict(),
  examples: [{ title: "Show history", input: {} }],
  handler: (_input, { session }) => ({ revision: session.revision, ...session.history.view() }),
});
