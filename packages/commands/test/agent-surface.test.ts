import { ErrorCode } from "@torvel/contracts";
import { afterEach, describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  agentError,
  type CatalogEntry,
  COMMANDS,
  type ConciseExperiment,
  type ConciseRun,
  policy,
  type Session,
} from "../src/index.ts";
import { AGENT, err, nextEvent, ok, session } from "./helpers.ts";

const open: Session[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => s.dispose()));
});

function opened(options: Parameters<typeof session>[0] = {}) {
  const s = session(options);
  open.push(s);
  return s;
}

const size = (x: unknown) => JSON.stringify(x).length;

const EXPERIMENT = {
  name: "Second operator",
  horizon: { value: 8, unit: "h" },
  replications: 5,
  candidates: [
    { id: "ops3", patches: [{ objectId: "pool_operators", path: ["capacity"], value: 3 }] },
  ],
  objectives: [{ metric: { scope: "system", metric: "throughputPerHour" }, direction: "maximize" }],
};

describe("command metadata agents rely on", () => {
  it.each(COMMANDS.map((c) => [c.name, c] as const))("%s: annotations follow scope", (_n, c) => {
    expect(c.annotations.readOnly).toBe(c.scope === "read");
    if (c.scope === "read") expect(c.annotations.destructive).toBe(false);
    // A revisioned edit fails with `conflict` when repeated, so it is idempotent.
    if (c.revisioned) expect(c.annotations.idempotent).toBe(true);
  });

  it.each(COMMANDS.filter((c) => c.job !== null).map((c) => [c.name, c] as const))(
    "%s: a job command has wait in, jobId and status out, and a real cancel command",
    (_n, c) => {
      const input = c.input as z.ZodObject;
      const output = c.output as z.ZodObject;
      expect(Object.keys(input.shape)).toContain("wait");
      expect(Object.keys(output.shape)).toEqual(expect.arrayContaining(["jobId", "status"]));
      expect(COMMANDS.map((x) => x.name)).toContain(c.job?.cancel);
    },
  );

  it.each(
    COMMANDS.filter((c) => Object.keys(c.agentDefaults).length > 0).map(
      (c) => [c.name, c] as const,
    ),
  )("%s: agent defaults are valid input fields", (_n, c) => {
    const shape = (c.input as z.ZodObject).shape;
    for (const [field, value] of Object.entries(c.agentDefaults)) {
      expect(Object.keys(shape)).toContain(field);
      expect(shape[field]?.safeParse(value).success).toBe(true);
    }
  });

  it("gives every error code a recovery step", () => {
    for (const code of ErrorCode.options) {
      const e = agentError({ code, message: "m" });
      expect(e.next.length, code).toBeGreaterThan(10);
      expect(["fix_input", "reread_then_retry", "retry_later", "ask_user", "stop"]).toContain(
        e.retry,
      );
    }
  });
});

describe("token-efficient reads", () => {
  it("catalog.list concise is a small fraction of detailed; with name it is the full entry", async () => {
    const s = opened();
    const detailed = await ok(s, "catalog.list", {});
    const concise = await ok<{ commands: Record<string, unknown>[] }>(s, "catalog.list", {
      responseFormat: "concise",
    });
    expect(size(concise)).toBeLessThan(size(detailed) / 10);
    expect(concise.commands[0]).not.toHaveProperty("inputSchema");
    expect(concise.commands.find((c) => c.name === "model.apply")).toMatchObject({
      annotations: { readOnly: false, destructive: true, idempotent: true },
    });
    const one = await ok<{ commands: CatalogEntry[] }>(s, "catalog.list", {
      name: "model.apply",
      responseFormat: "concise",
    });
    expect(one.commands[0]?.inputSchema).toBeDefined();
  });

  it("results.get concise names objects, rounds numbers and keeps the CI", async () => {
    const s = opened();
    await ok(s, "sample.open", { name: "production-line" });
    const { runId } = await ok<{ runId: string }>(s, "simulation.start", {
      replications: 3,
      horizon: { value: 8, unit: "h" },
      warmup: { value: 1, unit: "h" },
      wait: true,
    });
    const detailed = await ok(s, "results.get", { runId });
    const concise = await ok<ConciseRun>(s, "results.get", { runId, responseFormat: "concise" });
    expect(size(concise)).toBeLessThan(size(detailed) / 2);
    const cutting = concise.objects.find((o) => o.id === "proc_cutting");
    expect(cutting?.name).toBe("Cutting");
    const util = cutting?.metrics.utilizationCalendar;
    expect(util?.unit).toBe("fraction");
    expect(String(util?.mean).replace(/^0\.|-/, "").length).toBeLessThanOrEqual(5);
    expect(concise.system.throughputPerHour?.ci95).toBeGreaterThan(0);
    // Without responseFormat (the GUI), the shape is unchanged.
    expect(detailed).toHaveProperty("manifest");
  });

  it("experiment results stay small and carry the same verdict as the full result", async () => {
    const s = opened();
    await ok(s, "sample.open", { name: "production-line" });
    const run = await ok<{ jobId: string; experimentId: string }>(s, "experiment.run", {
      definition: EXPERIMENT,
      wait: true,
    });
    const full = await ok<{ result: { ranking: { verdict: unknown } } }>(s, "results.get", {
      experimentId: run.experimentId,
    });
    const concise = await ok<ConciseExperiment>(s, "results.get", {
      experimentId: run.experimentId,
      responseFormat: "concise",
    });
    expect(concise.verdict).toEqual(full.result.ranking.verdict);
    expect(size(concise)).toBeLessThan(size(full) / 3);
    const candidate = concise.arms.find((a) => a.id === "ops3");
    expect(candidate?.patches).toEqual(["pool_operators.capacity = 3"]);
    expect(candidate?.metrics[0]?.vsBaseline).not.toBeNull();
    // No comparison is reported as significant without the Holm family it was judged in.
    const candidates = concise.arms.filter((a) => a.role === "candidate").length;
    for (const arm of concise.arms.filter((a) => a.role === "candidate"))
      for (const m of arm.metrics)
        expect(m.vsBaseline?.judged).toMatchObject({ method: "holm", familySize: candidates });
    const status = await ok<{ result: ConciseExperiment }>(s, "experiment.status", {
      jobId: run.jobId,
      responseFormat: "concise",
    });
    expect(status.result).toEqual(concise);
  }, 60_000);
});

describe("results.list pagination", () => {
  it("pages newest first with total and nextCursor", async () => {
    const s = opened();
    await ok(s, "sample.open", { name: "warehouse" });
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await ok<{ runId: string }>(s, "simulation.start", {
        replications: 1,
        horizon: { value: 1, unit: "h" },
        warmup: { value: 0, unit: "s" },
        wait: true,
      });
      ids.push(r.runId);
    }
    type Page = { results: { id: string }[]; total: number; nextCursor: string | null };
    const first = await ok<Page>(s, "results.list", { limit: 2 });
    expect(first.total).toBe(3);
    expect(first.results.map((r) => r.id)).toEqual([ids[2], ids[1]]);
    const second = await ok<Page>(s, "results.list", { limit: 2, cursor: first.nextCursor });
    expect(second.results.map((r) => r.id)).toEqual([ids[0]]);
    expect(second.nextCursor).toBeNull();
    expect((await ok<Page>(s, "results.list", { kind: "experiment" })).total).toBe(0);
  });
});

describe("audit.list pagination", () => {
  type Page = {
    entries: { seq: number; input: string }[];
    total: number;
    nextCursor: string | null;
  };

  it("pages newest first with total and a cursor that stays put as entries arrive", async () => {
    const s = opened();
    for (let i = 0; i < 5; i++) await s.dispatch("project.info", {}, AGENT);
    const first = await ok<Page>(s, "audit.list", { limit: 2 });
    expect(first.total).toBe(5);
    expect(first.entries.map((e) => e.seq)).toEqual([5, 4]);
    expect(first.nextCursor).not.toBeNull();
    // A new entry between pages does not shift the next page.
    await s.dispatch("project.info", {}, AGENT);
    const second = await ok<Page>(s, "audit.list", { limit: 2, cursor: first.nextCursor });
    expect(second.entries.map((e) => e.seq)).toEqual([3, 2]);
    const last = await ok<Page>(s, "audit.list", { limit: 2, cursor: second.nextCursor });
    expect(last.entries.map((e) => e.seq)).toEqual([1]);
    expect(last.nextCursor).toBeNull();
    expect(last.total).toBe(6);
  });

  it("rejects a malformed cursor as invalid input", async () => {
    const s = opened();
    for (const cursor of ["abc", "-1", "0", "1.5", ""]) {
      expect((await err(s, "audit.list", { cursor })).code).toBe("invalid_input");
    }
  });

  it("gives agents a page of 20 by default", () => {
    const c = COMMANDS.find((x) => x.name === "audit.list");
    expect(c?.agentDefaults).toEqual({ limit: 20 });
  });
});

describe("approval.withdraw", () => {
  it("withdraws only the caller's waiting call, which then fails and never runs", async () => {
    const s = opened({ agentPolicy: policy(["write"], ["write"]) });
    await ok(s, "sample.open", { name: "warehouse" });
    const pending = nextEvent(s, "approval.pending");
    const call = s.dispatch(
      "model.apply",
      {
        expectedRevision: s.revision,
        ops: [{ op: "set_parameter", objectId: "q_dock", path: ["name"], value: "Dock" }],
      },
      AGENT,
    );
    await pending;
    const other = await ok<{ withdrawn: unknown[] }>(
      s,
      "approval.withdraw",
      {},
      {
        kind: "mcp",
        client: "someone-else",
      },
    );
    expect(other.withdrawn).toEqual([]);
    const mine = await ok<{ withdrawn: { command: string }[] }>(s, "approval.withdraw", {}, AGENT);
    expect(mine.withdrawn.map((a) => a.command)).toEqual(["model.apply"]);
    const r = await call;
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("cancelled");
    expect(s.requireDoc().files.project.model.objects.find((o) => o.id === "q_dock")?.name).toBe(
      "Dock staging",
    );
    expect((await err(s, "approval.withdraw", {}, { kind: "gui" })).code).toBe("permission_denied");
  });
});
