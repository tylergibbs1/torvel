import type { AuditEntry } from "@torvel/commands/wire";
import type { ErrorCode } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { statusOf } from "../src/data/server/activity.ts";
import type { ActivityStatus, AgentActivity } from "../src/data/types.ts";
import { LAYOUT_VERSION, type PanelLayout } from "../src/state/panels.ts";
import {
  groupActivity,
  rowStatus,
  STATUS_BADGE,
  summaryText,
} from "../src/workspace/agent/activity-summary.ts";
import { approvalTitle, approvalToasts } from "../src/workspace/agent/approval-toasts.tsx";
import { toastOffset } from "../src/workspace/toast-offset.ts";

const act = (over: Partial<AgentActivity>): AgentActivity => ({
  id: "a",
  time: "10:00:00",
  at: 0,
  agent: "claude",
  command: "model.apply",
  scope: "write",
  summary: "",
  diff: [
    {
      objectId: "proc_assembly",
      object: "Assembly",
      subject: "block",
      change: "changed",
      field: "capacity",
      before: "2",
      after: "3",
    },
  ],
  status: "applied",
  revision: null,
  simTime: null,
  approvalId: null,
  ...over,
});

/** Every status the feed can show; the Record makes a new one a compile error until listed. */
const EXPECTED: Record<ActivityStatus, { badge: string | null; summary: string }> = {
  proposed: { badge: null, summary: "Change 1 block" },
  applied: { badge: null, summary: "Changed 1 block" },
  reverted: { badge: "undone", summary: "Changed 1 block" },
  rejected: { badge: "rejected by you", summary: "1 change rejected by you" },
  expired: { badge: "expired", summary: "1 request expired before you decided" },
  conflict: { badge: "out of date", summary: "1 change was out of date" },
  denied: { badge: "denied", summary: "1 request denied: missing scope" },
  failed: { badge: "failed", summary: "1 command failed" },
};

describe("agent activity states", () => {
  it.each(Object.entries(EXPECTED) as [ActivityStatus, (typeof EXPECTED)[ActivityStatus]][])(
    "%s renders its own badge and summary",
    (status, expected) => {
      const [group] = groupActivity([act({ status })]);
      if (group === undefined) throw new Error("no row");
      expect(group.kind).toBe(status === "proposed" ? "pending" : "settled");
      const s = rowStatus(group);
      const badge = s === null ? null : STATUS_BADGE[s];
      expect(badge === null ? null : badge.label).toBe(
        expected.badge === null ? null : `agentFeed.status.${status}`,
      );
      expect(summaryText([act({ status })], status === "proposed" ? "ask" : "done")).toBe(
        expected.summary,
      );
    },
  );

  it("maps every audit outcome to a status: rejection is the user's, denial a missing scope", () => {
    const entry = (ok: boolean, errorCode: ErrorCode | null, command = "model.apply") =>
      ({ ok, errorCode, command }) satisfies Pick<
        z.infer<typeof AuditEntry>,
        "ok" | "errorCode" | "command"
      >;
    expect(statusOf(entry(true, null))).toBe("applied");
    expect(statusOf(entry(true, null, "history.undo"))).toBe("reverted");
    expect(statusOf(entry(false, "approval_rejected"))).toBe("rejected");
    expect(statusOf(entry(false, "approval_timeout"))).toBe("expired");
    expect(statusOf(entry(false, "conflict"))).toBe("conflict");
    expect(statusOf(entry(false, "permission_denied"))).toBe("denied");
    expect(statusOf(entry(false, "validation_failed"))).toBe("failed");
  });
});

describe("approval toasts: one primary surface per pending state", () => {
  it("groups by agent, shows identical proposals once, and counts every decision", () => {
    const feed = [
      act({ id: "approval_2", status: "proposed" }),
      act({ id: "approval_1", status: "proposed" }),
      act({ id: "approval_3", agent: "other", status: "proposed" }),
      act({ id: "audit_1" }),
    ];
    const toasts = approvalToasts(feed, false);
    expect(toasts.map((x) => [x.agent, x.ids, x.distinct.length])).toEqual([
      ["other", ["approval_3"], 1],
      ["claude", ["approval_1", "approval_2"], 1],
    ]);
    const claude = toasts[1];
    if (claude === undefined) throw new Error("no toast");
    // Two decisions wait, as the chip and strip say, even though the body shows one diff.
    expect(approvalTitle(claude)).toBe("claude wants 2 changes");
  });

  it("shows nothing while Agent activity is open: its rows are the primary surface", () => {
    expect(approvalToasts([act({ status: "proposed" })], true)).toEqual([]);
  });

  it("counts every waiting decision in the title", () => {
    const [toast] = approvalToasts(
      [
        act({ id: "1", status: "proposed" }),
        act({ id: "2", status: "proposed", command: "scenario.create" }),
      ],
      false,
    );
    expect(toast && approvalTitle(toast)).toBe("claude wants 2 changes");
  });
});

describe("toast placement", () => {
  it("sits above an open dock and left of open Properties", () => {
    const layout = (dock: boolean, props: boolean): PanelLayout => ({
      version: LAYOUT_VERSION,
      panels: {
        dock: { size: 200, collapsed: !dock },
        properties: { size: 320, collapsed: !props },
      },
    });
    expect(toastOffset(layout(true, true), [], "page")).toEqual({ bottom: 216, right: 336 });
    expect(toastOffset(layout(false, false), [], "page")).toEqual({ bottom: 52, right: 60 });
    // A selection opens Properties even when its panel is folded.
    expect(toastOffset(layout(false, false), ["proc_a"], "page").right).toBe(336);
    // Regression: the save toast covered the canvas zoom pill and the minimap.
    expect(toastOffset(layout(false, false), [], "canvas").bottom).toBe(52 + 116);
  });
});
