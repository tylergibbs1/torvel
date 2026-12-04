import type { WorkspaceSource } from "../source.ts";
import { ServerClient } from "./client.ts";
import type { SourceChoice } from "./connection.ts";
import { ServerWorkspaceSource } from "./server-source.ts";

/**
 * The workspace for `choice`. A server choice is always the server: if it cannot be reached the
 * boot screen says so, and the built-in sample opens only when the user picks it (`?sample`).
 */
export function sourceFor(choice: SourceChoice, sample: () => WorkspaceSource): WorkspaceSource {
  switch (choice.kind) {
    case "server":
      return new ServerWorkspaceSource(new ServerClient(choice.endpoint));
    case "sample":
      return sample();
    case "misconfigured":
      return unavailable(choice.problem);
  }
}

/**
 * Stands in when the window was given a server it cannot use. The boot screen shows the problem
 * and never mounts the workspace, so nothing reads this; if something did, it fails loudly
 * instead of quietly showing data from somewhere else.
 */
function unavailable(problem: string): WorkspaceSource {
  return new Proxy({} as WorkspaceSource, {
    get(_, key) {
      throw new Error(`No workspace source (${problem}): source.${String(key)} was read`);
    },
  });
}
