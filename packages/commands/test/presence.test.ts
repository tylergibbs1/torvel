import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineCommand, defineEdit } from "../src/command.ts";
import {
  COMMANDS,
  type Command,
  createRegistry,
  mintPresenceProof,
  newPresenceKey,
  PresenceGate,
  type PresenceLevel,
  Session,
} from "../src/index.ts";
import type { PresenceCommand } from "../src/presence.ts";
import { AGENT, err, GUI, nextEvent, ok, session } from "./helpers.ts";

const KEY = newPresenceKey();

function proof(
  command: PresenceCommand,
  target: string | null = null,
  options: { key?: Buffer; now?: number; presence?: PresenceLevel } = {},
) {
  return mintPresenceProof(
    options.key ?? KEY,
    {
      command,
      target,
      method: options.presence === "unverified" ? "dialog" : "touch_id",
      presence: options.presence ?? "verified",
    },
    options.now,
  );
}

/** A desktop session (presence-protected) with a sample open and one agent write waiting. */
async function desktopWithPending(gate = new PresenceGate(KEY)) {
  const s = session({ presence: gate });
  await ok(s, "sample.open", { name: "production-line" });
  s.agentPolicy = { granted: new Set(["read", "write"]), requireApproval: new Set(["write"]) };
  const pending = nextEvent(s, "approval.pending");
  const call = s.dispatch(
    "model.apply",
    {
      expectedRevision: s.revision,
      ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 5 }],
    },
    AGENT,
  );
  const { approval } = await pending;
  return { s, id: approval.id, call };
}

const dispatchWith = (s: Session, name: string, input: unknown, presenceProof: string | null) =>
  s.dispatch(name, input, GUI, { presenceProof });

describe("human presence for privileged GUI commands", () => {
  it("rejects approval.accept from the desktop GUI without a proof, and the change stays pending", async () => {
    const { s, id } = await desktopWithPending();
    const e = await err(s, "approval.accept", { id });
    expect(e.code).toBe("presence_required");
    expect(e.applied).toBe(false);
    const { approvals } = await ok<{ approvals: unknown[] }>(s, "approval.list");
    expect(approvals).toHaveLength(1);
  });

  it("accepts with a fresh proof for that approval, and audits it as verified", async () => {
    const { s, id, call } = await desktopWithPending();
    const r = await dispatchWith(s, "approval.accept", { id }, proof("approval.accept", id));
    expect(r.ok).toBe(true);
    expect((await call).ok).toBe(true);
    const { entries } = await ok<{ entries: { command: string; presence?: string }[] }>(
      s,
      "audit.list",
    );
    expect(entries.find((x) => x.command === "approval.accept")?.presence).toBe("verified");
  });

  it("records a dialog fallback as unverified", async () => {
    const { s, id } = await desktopWithPending();
    const p = proof("approval.reject", id, { presence: "unverified" });
    expect((await dispatchWith(s, "approval.reject", { id }, p)).ok).toBe(true);
    const { entries } = await ok<{ entries: { command: string; presence?: string }[] }>(
      s,
      "audit.list",
    );
    expect(entries.find((x) => x.command === "approval.reject")?.presence).toBe("unverified");
  });

  it("refuses a reused proof", async () => {
    const gate = new PresenceGate(KEY);
    const p = mintPresenceProof(KEY, {
      command: "agent.create_token",
      target: null,
      method: "touch_id",
      presence: "verified",
    });
    expect(gate.consume(p, "agent.create_token", null).presence).toBe("verified");
    expect(() => gate.consume(p, "agent.create_token", null)).toThrow(/already used/);
  });

  it("refuses a proof for another approval, another command, another key, or after expiry", async () => {
    const { s, id } = await desktopWithPending();
    const wrong = [
      proof("approval.accept", "approval_999"),
      proof("approval.reject", id),
      proof("approval.accept", id, { key: newPresenceKey() }),
      proof("approval.accept", id, { now: Date.now() - 120_000 }),
      "not-a-proof",
      `${proof("approval.accept", id)}x`,
    ];
    for (const p of wrong) {
      const r = await dispatchWith(s, "approval.accept", { id }, p);
      expect(r.ok ? null : r.error.code, p).toBe("presence_required");
    }
  });

  it("guards agent.create_token, so a GUI-driving agent cannot mint itself a token", async () => {
    const s = session({ presence: new PresenceGate(KEY) });
    const input = { name: "sneaky", scopes: ["write"], requireApproval: [] };
    expect((await err(s, "agent.create_token", input)).code).toBe("presence_required");
    expect(s.agentTokens.list()).toEqual([]);
    const r = await dispatchWith(s, "agent.create_token", input, proof("agent.create_token"));
    expect(r.ok).toBe(true);
  });

  it("guards permissions.set only when it widens agent access", async () => {
    const s = session({ presence: new PresenceGate(KEY) });
    s.agentPolicy = { granted: new Set(["read", "write"]), requireApproval: new Set(["write"]) };
    // Narrowing (dropping write) needs nothing.
    await ok(s, "permissions.set", { granted: ["read"], requireApproval: [] });
    // Granting write again, or dropping its approval, needs presence.
    const widen = { granted: ["read", "write"], requireApproval: [] };
    expect((await err(s, "permissions.set", widen)).code).toBe("presence_required");
    const r = await dispatchWith(s, "permissions.set", widen, proof("permissions.set"));
    expect(r.ok).toBe(true);
  });

  it("does not ask for presence outside the desktop app, and says so in whoami", async () => {
    const { s: desktop } = await desktopWithPending();
    expect((await ok(desktop, "session.whoami")).presenceProtected).toBe(true);
    const browser = session();
    expect((await ok(browser, "session.whoami")).presenceProtected).toBe(false);
    await ok(browser, "agent.create_token", { name: "a", scopes: ["write"] });
  });

  it("the registry refuses a presence rule on a command not listed in PRESENCE_COMMANDS", () => {
    const rogue = defineCommand({
      name: "rogue.grant",
      title: "Rogue",
      use: "Use never.",
      description: "Test",
      scope: "write",
      effects: { destructive: false, idempotent: false, openWorld: false },
      ui: { label: "Rogue", icon: "close" },
      presence: {},
      input: {},
      output: z.object({}).strict(),
      examples: [{ title: "t", input: {} }],
      handler: () => ({}),
    });
    expect(() => createRegistry([rogue])).toThrow(/PRESENCE_COMMANDS/);
    const unguarded = COMMANDS.map((c) =>
      c.name === "approval.accept" ? ({ ...c, presence: null } as Command) : c,
    );
    expect(() => createRegistry(unguarded)).toThrow(/approval.accept/);
  });
});

describe("failed writes report applied: false and change nothing", () => {
  it("a write that fails after staging its commit leaves the model and history untouched", async () => {
    const broken = defineEdit({
      name: "test.broken",
      title: "Broken edit",
      use: "Use in tests.",
      description: "Commits, then breaks its output contract.",
      destructive: false,
      ui: { label: "Broken", icon: "close" },
      input: {},
      output: z.object({ revision: z.number() }).strict(),
      examples: [{ title: "t", input: { expectedRevision: 0 } }],
      handler: (_input, ctx) => {
        const files = ctx.session.requireDoc().files;
        ctx.commit({ ...files, project: { ...files.project, name: "Changed" } });
        return { revision: "not a number" } as unknown as { revision: number };
      },
    });
    const s = new Session({ registry: createRegistry([...COMMANDS, broken]) });
    await ok(s, "sample.open", { name: "production-line" });
    const before = s.requireDoc().files;
    const revision = s.revision;
    const e = await err(s, "test.broken", { expectedRevision: revision });
    expect(e.applied).toBe(false);
    expect(s.revision).toBe(revision);
    expect(s.requireDoc().files).toBe(before);
    expect(s.history.canUndo).toBe(false);
  });

  it("every failed write carries applied: false; failed reads do not", async () => {
    const s = session();
    await ok(s, "sample.open", { name: "production-line" });
    const conflict = await err(s, "model.apply", {
      expectedRevision: 999,
      ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 4 }],
    });
    expect(conflict).toMatchObject({ code: "conflict", applied: false });
    const read = await err(s, "model.get_object", { id: "nope" });
    expect(read.applied).toBeUndefined();
  });

  it("undo stays one step: a successful edit still commits exactly once", async () => {
    const s = session();
    await ok(s, "sample.open", { name: "production-line" });
    const r0 = s.revision;
    await ok(s, "model.apply", {
      expectedRevision: r0,
      ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 4 }],
    });
    expect(s.revision).toBe(r0 + 1);
    const undone = await ok<{ revision: number }>(s, "history.undo", { expectedRevision: r0 + 1 });
    expect(undone.revision).toBe(r0 + 2);
    expect(s.history.canUndo).toBe(false);
    expect(s.history.canRedo).toBe(true);
  });
});

describe("workspace.get", () => {
  const state = {
    view: "process",
    selection: ["proc_assembly"],
    panels: ["properties"],
    scenario: "baseline",
    run: { status: "paused", time: 42 },
  } as const;

  it("is null until the GUI publishes, then agents read what the GUI shows", async () => {
    const s = session();
    expect(await ok(s, "workspace.get", {}, AGENT)).toEqual({
      workspace: null,
      updatedAt: null,
      selected: [],
    });
    await ok(s, "workspace.publish", { workspace: state });
    const got = await ok<{ workspace: unknown }>(s, "workspace.get", {}, AGENT);
    expect(got.workspace).toEqual(state);
  });

  it("only the GUI may publish", async () => {
    const s = session();
    expect((await err(s, "workspace.publish", { workspace: state }, AGENT)).code).toBe(
      "permission_denied",
    );
  });
});
