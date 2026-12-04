import { defineCommand } from "../command.ts";
import { DoctorReport, runDoctor } from "../doctor/index.ts";

export const systemDoctor = defineCommand({
  name: "system.doctor",
  title: "Doctor",
  use: "Use when the agent connection or the install misbehaves (unauthorized, server unreachable, tools missing) to find out what is wrong and how to fix it.",
  description:
    "Checks Node against the required version, the CLI, each agent client's MCP config (claude-code, claude-desktop, cursor, codex), the app's server and the agent token they connect with, the project folder, the optional 3D mesh pack and local ports. Each check is ok, warn or fail with a one-line fix. Tokens are never shown. ok is false when any check failed.",
  scope: "read",
  effects: { openWorld: true },
  ui: { label: "Doctor", icon: "shield-check" },
  input: {},
  output: DoctorReport,
  examples: [{ title: "Check the install", input: {} }],
  handler: (_input, { session }) => runDoctor(session.document?.dir ?? null),
});
