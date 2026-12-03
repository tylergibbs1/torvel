import { z } from "zod";
import { Scope } from "./scope.ts";

/** What the GUI may see about an agent token: never the secret. */
export const AgentTokenInfo = z
  .object({
    name: z.string(),
    actor: z.string(),
    granted: z.array(Scope),
    requireApproval: z.array(Scope),
    createdAt: z.string(),
  })
  .strict();
export type AgentTokenInfo = z.infer<typeof AgentTokenInfo>;
