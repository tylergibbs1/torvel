import {
  applyDynamics,
  DynamicsDocument,
  DynamicsOp,
  dynamicsIssues,
  HybridIssue,
} from "@torvel/hybrid";
import { z } from "zod";
import { defineCommand, defineEdit, needsProject } from "../command.ts";
import { currentFiles } from "./shared.ts";

/**
 * The project's system dynamics and agent-based parts (`dynamics.json`). The
 * stock-and-flow and statechart canvases edit them only through dynamics.apply.
 */

export const dynamicsGet = defineCommand({
  name: "dynamics.get",
  title: "Get dynamics",
  use: "Use to read the open project's system dynamics and agent-based parts, their couplings and diagram positions.",
  description:
    "Returns the project's dynamics document (dynamics.json): the sd and abm parts, the couplings, and where each stock-and-flow variable and statechart state sits on its diagram, with the issues each part has on its own.",
  scope: "read",
  enabled: needsProject,
  ui: { label: "Dynamics", icon: "layers" },
  input: {},
  output: z
    .object({
      revision: z.number().int(),
      document: DynamicsDocument,
      issues: z.array(HybridIssue),
    })
    .strict(),
  examples: [{ title: "Read", input: {} }],
  handler: (_input, { session }) => {
    const { dynamics } = currentFiles(session);
    return { revision: session.revision, document: dynamics, issues: dynamicsIssues(dynamics) };
  },
});

export const dynamicsApply = defineEdit({
  name: "dynamics.apply",
  title: "Apply dynamics edits",
  use: "Use to change the project's system dynamics or agent-based model (variables, lookups, agent types, populations, couplings, diagram positions) as one undoable step.",
  destructive: true,
  description:
    'Applies a batch of edits to dynamics.json atomically as one undo step. set_sd and set_abm replace a whole part (null removes it). {op: "sd", edit} and {op: "abm", edit} make one fine-grained change: put_sd_variable (kind stock, flow, aux or parameter) and put_agent_type add or replace by name, remove_sd_variable also unlinks the variable from stocks, put_lookup, remove_lookup, set_sd_time, set_populations, set_environment, set_abm_time. move_node places a diagram node (an SD variable name, or type.state). Returns the issues the parts have afterwards: the edit is kept even when there are some, so fix forward.',
  ui: { label: "Apply Dynamics Edits", icon: "edit" },
  input: { ops: z.array(DynamicsOp).min(1).max(500) },
  output: z.object({ revision: z.number().int(), issues: z.array(HybridIssue) }).strict(),
  examples: [
    {
      title: "Add a backlog stock",
      input: {
        expectedRevision: 1,
        ops: [
          {
            op: "set_sd",
            model: {
              time: { start: 0, stop: 48, dt: 0.25, units: "hour" },
              stocks: [{ name: "Backlog", initial: 0, inflows: ["orders"], units: "orders" }],
              flows: [{ name: "orders", equation: "12", units: "orders/hour" }],
            },
          },
          { op: "move_node", diagram: "stockFlow", key: "Backlog", x: 200, y: 120 },
        ],
      },
    },
  ],
  handler: (input, ctx) => {
    const files = currentFiles(ctx.session);
    const dynamics = applyDynamics(files.dynamics, input.ops);
    const { revision } = ctx.commit({ ...files, dynamics });
    return { revision, issues: dynamicsIssues(dynamics) };
  },
});
