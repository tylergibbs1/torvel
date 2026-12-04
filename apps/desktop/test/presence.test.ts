import { newPresenceKey, PresenceGate } from "@torvel/commands/presence";
import { describe, expect, it } from "vitest";
import { type PresencePrompts, PresenceRequestArg, requirePresence } from "../src/presence.ts";

const key = newPresenceKey();
const dialogNo: PresencePrompts["dialog"] = async () => false;

describe("desktop presence", () => {
  it("Touch ID success mints one verified proof per approval for Accept all", async () => {
    const reasons: string[] = [];
    const r = await requirePresence(
      key,
      { action: "approval.accept", ids: ["approval_1", "approval_2"] },
      {
        touchId: async (reason) => {
          reasons.push(reason);
        },
        windowsHello: null,
        dialog: dialogNo,
      },
    );
    expect(reasons).toEqual(["approve 2 changes agents proposed"]);
    if (!r.ok) throw new Error("expected proofs");
    expect(r.presence).toBe("verified");
    const gate = new PresenceGate(key);
    expect(gate.consume(r.proofs[0] ?? null, "approval.accept", "approval_1").presence).toBe(
      "verified",
    );
    expect(() => gate.consume(r.proofs[1] ?? null, "approval.accept", "approval_1")).toThrow();
    expect(gate.consume(r.proofs[1] ?? null, "approval.accept", "approval_2").method).toBe(
      "touch_id",
    );
  });

  it("a cancelled OS prompt mints nothing and never falls back to a clickable dialog", async () => {
    let dialogShown = false;
    const r = await requirePresence(
      key,
      { action: "agent.create_token" },
      {
        touchId: async () => {
          throw new Error("User canceled");
        },
        windowsHello: null,
        dialog: async () => {
          dialogShown = true;
          return true;
        },
      },
    );
    expect(r).toEqual({ ok: false, reason: "cancelled" });
    expect(dialogShown).toBe(false);
  });

  it("without Touch ID or Windows Hello, a confirmed dialog yields unverified proofs", async () => {
    const r = await requirePresence(
      key,
      { action: "agent.create_token" },
      { touchId: null, windowsHello: async () => "unavailable", dialog: async () => true },
    );
    if (!r.ok) throw new Error("expected proofs");
    expect(r.presence).toBe("unverified");
    expect(new PresenceGate(key).consume(r.proofs[0] ?? null, "agent.create_token", null)).toEqual({
      presence: "unverified",
      method: "dialog",
    });
  });

  it("copying a token needs presence but no server proof", async () => {
    const r = await requirePresence(
      key,
      { action: "agent.copy_token" },
      { touchId: null, windowsHello: async () => "verified", dialog: dialogNo },
    );
    expect(r).toEqual({ ok: true, presence: "verified", proofs: [] });
  });

  it("the IPC boundary refuses requests it does not know", () => {
    for (const raw of [
      null,
      { action: "approval.accept", ids: [] },
      { action: "approval.accept" },
      { action: "agent.create_token", ids: ["x"] },
      { action: "history.undo" },
    ]) {
      expect(PresenceRequestArg.safeParse(raw).success, JSON.stringify(raw)).toBe(false);
    }
  });
});
