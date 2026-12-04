import { z } from "zod";
import { buildCommit, VERSION } from "../build-info.ts";
import { defineCommand } from "../command.ts";

export const systemVersion = defineCommand({
  name: "system.version",
  title: "Version",
  use: "Use first when reporting a problem, or to check which Torvel build and session you are talking to.",
  description:
    'The Torvel version and commit of the process that runs the session, and its mode: "local" (a session of its own, nobody is watching) or "connected" (the server behind the open app, where the user sees changes live).',
  scope: "read",
  ui: { label: "About Torvel", icon: "info" },
  input: {},
  output: z
    .object({
      version: z.string(),
      commit: z.string().min(1),
      mode: z.enum(["local", "connected"]),
    })
    .strict(),
  examples: [{ title: "Version", input: {} }],
  handler: (_input, { session }) => ({
    version: VERSION,
    commit: buildCommit(),
    mode: session.host === "server" ? ("connected" as const) : ("local" as const),
  }),
});
