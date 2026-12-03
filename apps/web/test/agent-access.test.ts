import { describe, expect, it } from "vitest";
import type { AgentAccess, AgentToken } from "../src/data/source.ts";
import type { AgentActivity } from "../src/data/types.ts";
import { actionFor, agentChip } from "../src/workspace/agent/agent-actions.ts";

const agents = {} as AgentAccess;
const token = (name: string, granted: AgentToken["granted"], approve: AgentToken["granted"] = []) =>
  ({ name, granted, requireApproval: approve, createdAt: "" }) satisfies AgentToken;
const activity = (over: Partial<AgentActivity>): AgentActivity => ({
  id: "a",
  time: "",
  agent: "claude",
  command: "model.apply",
  scope: "write",
  summary: "",
  diff: [],
  status: "applied",
  revision: null,
  ...over,
});

describe("agent chip", () => {
  it("shows the scopes agents really hold, not a fixed claim", () => {
    expect(agentChip(null, [])).toBe("Agents: offline");
    expect(agentChip(agents, [])).toBe("Agents: no access");
    expect(agentChip(agents, [token("claude", ["write", "read"], ["write"])])).toBe(
      "claude: read · write (approval)",
    );
    expect(agentChip(agents, [token("a", ["read"]), token("b", ["read"])])).toBe("2 agents");
  });
});

describe("activity actions", () => {
  it("offers Accept/Reject for proposals and Undo only for changes that can be reverted", () => {
    expect(actionFor(agents, activity({ status: "proposed" })).kind).toBe("decide");
    expect(actionFor(agents, activity({ revision: 7 })).kind).toBe("undo");
    expect(actionFor(agents, activity({ revision: null })).kind).toBe("none");
    expect(actionFor(null, activity({ revision: 7 })).kind).toBe("none");
  });
});
