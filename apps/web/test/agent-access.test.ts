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
  at: 0,
  agent: "claude",
  command: "model.apply",
  scope: "write",
  summary: "",
  diff: [],
  status: "applied",
  revision: null,
  simTime: null,
  approvalId: null,
  ...over,
});

describe("agent chip", () => {
  it("derives from live tokens and activity, never from a fixed claim", () => {
    expect(agentChip(null, [], [])).toBe("Agents: offline");
    expect(agentChip(agents, [], [])).toBe("No agents");
    const claude = token("claude", ["write", "read"], ["write"]);
    expect(agentChip(agents, [claude], [])).toBe("claude");
    expect(agentChip(agents, [token("a", ["read"]), token("b", ["read"])], [])).toBe("2 agents");
  });

  it("counts waiting changes, even from an agent whose token was revoked meanwhile", () => {
    const waiting = [
      activity({ id: "1", status: "proposed" }),
      activity({ id: "2", status: "proposed" }),
    ];
    expect(agentChip(agents, [], waiting)).toBe("claude · 2 waiting");
    expect(
      agentChip(agents, [], [...waiting, activity({ id: "3", agent: "b", status: "proposed" })]),
    ).toBe("3 changes waiting");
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
