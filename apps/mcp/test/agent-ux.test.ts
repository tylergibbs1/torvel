import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema, ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { createSession, policy, type Session } from "@torvel/commands";
import { describe, expect, it } from "vitest";
import { createMcpServer, localBackend, NESTED_SCHEMA_BUDGET, type Toolset } from "../src/index.ts";

async function connect(session: Session, toolset: Toolset = "core", waitLimitMs?: number) {
  const server = await createMcpServer({
    backend: localBackend(session),
    toolset,
    ...(waitLimitMs === undefined ? {} : { waitLimitMs }),
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-agent", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

async function withSample(
  agentPolicy = policy(["write", "run", "export"], []),
  toolset: Toolset = "core",
  waitLimitMs?: number,
) {
  const session = createSession({ agentPolicy });
  await session.dispatch("sample.open", { name: "production-line" }, { kind: "gui" });
  return { session, client: await connect(session, toolset, waitLimitMs) };
}

const ALL = [policy(["write", "run", "export"], []), "all"] as const;

/** Pinned ceiling for the core listing a model is sent; raise it only with a reason. */
const CORE_LISTING_CHARS = 20_000;

// biome-ignore lint/suspicious/noExplicitAny: tool results are JSON the assertions inspect.
type Json = any;
const body = (r: { [key: string]: unknown }): Json =>
  JSON.parse((r.content as { text: string }[])[0]?.text ?? "null");

const EXPERIMENT = {
  name: "Third operator",
  horizon: { value: 168, unit: "h" },
  warmup: { value: 24, unit: "h" },
  replications: 20,
  candidates: [
    { id: "ops3", patches: [{ objectId: "pool_operators", path: ["capacity"], value: 3 }] },
  ],
  objectives: [{ metric: { scope: "system", metric: "throughputPerHour" }, direction: "maximize" }],
};

describe("tool definitions", () => {
  it("annotate effects, name tools (not commands) and advertise agent defaults", async () => {
    const { client } = await withSample(...ALL);
    const { tools } = await client.listTools();
    const tool = (n: string) => tools.find((t) => t.name === n);
    expect(tool("model_inspect")?.annotations).toMatchObject({
      readOnlyHint: true,
      openWorldHint: false,
    });
    expect(tool("scenario_delete")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
    });
    expect(tool("experiment_run")?.annotations).toMatchObject({
      destructiveHint: false,
      idempotentHint: false,
    });
    expect(tool("project_save")?.annotations?.openWorldHint).toBe(true);
    // Every command name in agent-facing text is the callable tool name.
    const dotted =
      /\b(model|results|simulation|experiment|history|scenario|catalog|project)\.(?!json\b)[a-z_]+\b/;
    for (const t of tools) expect(t.description, t.name).not.toMatch(dotted);
    const results = tool("results_get");
    expect(results?.description).toContain('responseFormat "concise"');
    const properties = results?.inputSchema.properties as Record<string, { default?: unknown }>;
    expect(properties.responseFormat?.default).toBe("concise");
    expect(tool("experiment_run")?.description).toContain("job_cancel");
  });

  it("keep every nested schema within budget so definitions stay small", async () => {
    const { client } = await withSample(...ALL);
    const { tools } = await client.listTools();
    const apply = tools.find((t) => t.name === "model_apply");
    expect(JSON.stringify(apply?.inputSchema).length).toBeLessThan(10_000);
    expect(JSON.stringify(apply?.inputSchema)).toContain(
      'catalog_list {\\"name\\":\\"model_apply\\"}',
    );
    // "all" lists every command, so its total grows with the command count by design; the
    // listing agents get by default is capped separately (core toolset, below). What must not
    // grow is the cost per tool: the average stays within the nested-schema budget, and no
    // single tool outgrows model_apply's ceiling.
    const sizes = tools.map((t) => JSON.stringify(t.inputSchema).length);
    const average = sizes.reduce((n, size) => n + size, 0) / sizes.length;
    expect(average).toBeLessThan(NESTED_SCHEMA_BUDGET);
    expect(Math.max(...sizes)).toBeLessThan(10_000);
  });
});

describe("tool calls", () => {
  it("return concise results by default, with a resource link to the run", async () => {
    const { client } = await withSample();
    const run = await client.callTool({
      name: "simulation_start",
      arguments: { replications: 2, wait: true },
    });
    expect(run.isError).toBeFalsy();
    const runId = body(run).runId as string;
    expect(run.content).toContainEqual(
      expect.objectContaining({ type: "resource_link", uri: `torvel://results/${runId}` }),
    );
    const concise = await client.callTool({ name: "results_get", arguments: { runId } });
    expect(body(concise)).toMatchObject({ kind: "run", responseFormat: "concise" });
    const detailed = await client.callTool({
      name: "results_get",
      arguments: { runId, responseFormat: "detailed" },
    });
    expect(body(detailed)).toHaveProperty("manifest");
    expect(JSON.stringify(body(concise)).length).toBeLessThan(
      JSON.stringify(body(detailed)).length / 2,
    );
  });

  it("accept tool names where a command name is expected", async () => {
    const { client } = await withSample();
    await client.listTools();
    const r = await client.callTool({ name: "catalog_list", arguments: { name: "model_apply" } });
    expect(body(r).commands[0].name).toBe("model.apply");
  });

  it("serve every command's full schema within one read, as the elided definitions promise", async () => {
    const { client } = await withSample();
    const { tools } = await client.listTools();
    const all = await client.callTool({
      name: "catalog_list",
      arguments: { responseFormat: "concise" },
    });
    const names: string[] = body(all).commands.map((c: { name: string }) => c.name);
    expect(names.length).toBeGreaterThan(tools.length / 2);
    for (const name of names) {
      const r = await client.callTool({ name: "catalog_list", arguments: { name } });
      expect(r.isError, `${name}: ${JSON.stringify(r.content).slice(0, 200)}`).not.toBe(true);
    }
  });

  it("return errors that say how to recover, in tool names", async () => {
    const { client, session } = await withSample();
    const stale = await client.callTool({
      name: "model_apply",
      arguments: {
        expectedRevision: session.revision - 1,
        ops: [{ op: "set_parameter", objectId: "q_raw", path: ["name"], value: "Raw" }],
      },
    });
    expect(stale.isError).toBe(true);
    const { error } = body(stale);
    expect(error).toMatchObject({ code: "conflict", retry: "reread_then_retry", applied: false });
    expect(error.next).toMatch(/project_info|model_inspect/);
    expect(error.next).not.toMatch(/project\.info|model\.inspect/);
  });

  it("report progress while waiting for a job and stop it when the call is cancelled", async () => {
    const { client, session } = await withSample();
    const seen: number[] = [];
    const controller = new AbortController();
    const call = client.callTool(
      { name: "simulation_start", arguments: { replications: 400, wait: true } },
      CallToolResultSchema,
      {
        signal: controller.signal,
        onprogress: (p) => {
          seen.push(p.progress);
          if (seen.length === 2) controller.abort();
        },
      },
    );
    await expect(call).rejects.toThrow();
    await expect
      .poll(() => session.jobs.get("job_1").status.status, { timeout: 20_000 })
      .toBe("cancelled");
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
  }, 30_000);

  it("finishes a waited job with its final status", async () => {
    const { client } = await withSample();
    const progress: string[] = [];
    const r = await client.callTool(
      {
        name: "experiment_run",
        arguments: { definition: { ...EXPERIMENT, replications: 3 }, wait: true },
      },
      CallToolResultSchema,
      { onprogress: (p) => progress.push(p.message ?? "") },
    );
    expect(r.isError).toBeFalsy();
    expect(body(r).status).toBe("completed");
    expect(progress.at(-1)).toMatch(/of \d+ replications done/);
  });

  it("tells the client it is waiting for approval and withdraws the request when cancelled", async () => {
    const { client, session } = await withSample(policy(["write"], ["write"]));
    const decisions: string[] = [];
    session.events.on((e) => {
      if (e.type === "approval.resolved") decisions.push(e.decision);
    });
    const controller = new AbortController();
    const messages: string[] = [];
    const call = client.callTool(
      {
        name: "model_apply",
        arguments: {
          expectedRevision: session.revision,
          ops: [{ op: "set_parameter", objectId: "q_raw", path: ["name"], value: "Raw" }],
        },
      },
      CallToolResultSchema,
      {
        signal: controller.signal,
        onprogress: (p) => {
          messages.push(p.message ?? "");
          controller.abort();
        },
      },
    );
    await expect(call).rejects.toThrow();
    expect(messages[0]).toMatch(/Waiting for the user to approve model_apply/);
    await expect.poll(() => session.approvals.list().length).toBe(0);
    expect(decisions).toEqual(["expired"]);
    expect(
      session.requireDoc().files.project.model.objects.find((o) => o.id === "q_raw")?.name,
    ).not.toBe("Raw");
  });
  it("withdraws only the cancelled call's approval, not the agent's other waiting calls", async () => {
    // Regression: cancelling one call withdrew every approval the agent had waiting, and kept
    // withdrawing new ones every 200 ms until the cancelled call settled.
    const { client, session } = await withSample(policy(["write"], ["write"]));
    const rename = (value: string) => ({
      name: "model_apply",
      arguments: {
        expectedRevision: session.revision,
        ops: [{ op: "set_parameter", objectId: "q_raw", path: ["name"], value }],
      },
    });
    const queued = new Promise<void>((resolve) => {
      const off = session.events.on((e) => {
        if (e.type === "approval.pending" && e.approval.input.includes("Kept")) {
          off();
          resolve();
        }
      });
    });
    const kept = client.callTool(rename("Kept"), CallToolResultSchema);
    await queued;
    const controller = new AbortController();
    const cancelled = client.callTool(rename("Dropped"), CallToolResultSchema, {
      signal: controller.signal,
      onprogress: () => controller.abort(),
    });
    await expect(cancelled).rejects.toThrow();
    await expect
      .poll(() => session.approvals.list().map((a) => a.input.includes("Kept")))
      .toEqual([true]);
    const [waiting] = session.approvals.list();
    if (waiting === undefined) throw new Error("no approval left");
    await session.dispatch("approval.accept", { id: waiting.id }, { kind: "gui" });
    expect((await kept).isError).toBeFalsy();
  });
});

describe("resources and prompts", () => {
  it("serve objects, results and command schemas by template; unknown URIs are protocol errors", async () => {
    const { client } = await withSample();
    const { resourceTemplates } = await client.listResourceTemplates();
    expect(resourceTemplates.map((t) => t.uriTemplate)).toEqual([
      "torvel://objects/{id}",
      "torvel://results/{id}",
      "torvel://commands/{name}",
    ]);
    const object = await client.readResource({ uri: "torvel://objects/proc_cutting" });
    expect((object.contents[0] as { text: string }).text).toContain("proc_cutting");
    const command = await client.readResource({ uri: "torvel://commands/model_apply" });
    expect(
      JSON.parse((command.contents[0] as { text: string }).text).commands[0].inputSchema,
    ).toBeDefined();
    const unknown = client.readResource({ uri: "torvel://nope" });
    await expect(unknown).rejects.toBeInstanceOf(McpError);
    await expect(unknown).rejects.toMatchObject({ code: ErrorCode.InvalidParams });
    await expect(client.readResource({ uri: "torvel://objects/missing" })).rejects.toMatchObject({
      code: ErrorCode.InvalidParams,
    });
  });

  it("offer workflow prompts that name real tools and check required arguments", async () => {
    const { client } = await withSample(...ALL);
    const { tools } = await client.listTools();
    const names = new Set(tools.map((t) => t.name));
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual([
      "find_bottleneck",
      "diagnose_object",
      "evaluate_change",
      "fix_validation",
    ]);
    for (const p of prompts) {
      const args = Object.fromEntries((p.arguments ?? []).map((a) => [a.name, "Inspection"]));
      const got = await client.getPrompt({ name: p.name, arguments: args });
      const content = got.messages[0]?.content;
      const text = content?.type === "text" ? content.text : "";
      expect(text.length).toBeGreaterThan(0);
      for (const mentioned of text.match(/\b[a-z]+_[a-z_]+\b/g) ?? []) {
        if (
          /^(model|results|simulation|experiment|history|scenario|project|catalog)_/.test(mentioned)
        ) {
          expect(names, `${p.name} names ${mentioned}`).toContain(mentioned);
        }
      }
    }
    await expect(
      client.getPrompt({ name: "diagnose_object", arguments: {} }),
    ).rejects.toMatchObject({
      code: ErrorCode.InvalidParams,
    });
  });
});

describe("checks built into write and run calls", () => {
  it("flags an edit that introduces validation issues, keeps it and names the objects", async () => {
    const { client, session } = await withSample();
    const r = await client.callTool({
      name: "model_apply",
      arguments: {
        expectedRevision: session.revision,
        ops: [{ op: "disconnect", from: "router_quality", to: "sink_shipped" }],
      },
    });
    expect(r.isError).toBe(true);
    const { error, result } = body(r);
    expect(error).toMatchObject({ code: "check_failed", applied: true, retry: "stop" });
    expect(error.message).toContain('Sink "Shipped"');
    expect(error.message).not.toContain("sink_shipped");
    expect(error.next).toContain("history_undo");
    expect(result.revision).toBe(session.revision);
    expect(
      session.requireDoc().files.project.model.connections.some((c) => c.to === "sink_shipped"),
    ).toBe(false);
  });

  it("fails a run that misses its expectation, keeps the run, and passes one that meets it", async () => {
    const { client } = await withSample();
    const missed = await client.callTool({
      name: "simulation_start",
      arguments: {
        replications: 2,
        wait: true,
        expect: [{ metric: { scope: "system", metric: "throughputPerHour" }, min: 1e9 }],
      },
    });
    expect(missed.isError).toBe(true);
    const { error, result } = body(missed);
    expect(error).toMatchObject({ code: "check_failed", applied: true });
    expect(result.expectation.ok).toBe(false);
    const listed = await client.callTool({ name: "results_list", arguments: {} });
    expect(JSON.stringify(listed.content)).toContain(result.runId);
    const met = await client.callTool({
      name: "simulation_start",
      arguments: {
        replications: 2,
        wait: true,
        expect: [{ metric: { scope: "system", metric: "throughputPerHour" }, min: 0.001 }],
      },
    });
    expect(met.isError).toBeFalsy();
    expect(body(met).expectation.ok).toBe(true);
  });
});

describe("a waited call that outlives the wait limit", () => {
  it("answers still_running with the jobId, follows the same job on a repeat, and job_status finishes it", async () => {
    const { client, session } = await withSample(undefined, "core", 50);
    const args = { replications: 300, wait: true };
    const first = await client.callTool({ name: "simulation_start", arguments: args });
    expect(first.isError).toBe(true);
    const { error } = body(first);
    expect(error).toMatchObject({ code: "still_running", retry: "retry_later", jobId: "job_1" });
    expect(error.next).toContain("job_status");
    const again = await client.callTool({ name: "simulation_start", arguments: args });
    expect(body(again).error.jobId).toBe("job_1");
    expect(session.jobs.find("job_2")).toBeUndefined();
    await expect
      .poll(
        async () => {
          const s = await client.callTool({ name: "job_status", arguments: { jobId: "job_1" } });
          return body(s).job.status;
        },
        { timeout: 60_000, interval: 200 },
      )
      .toBe("completed");
  }, 90_000);
});

describe("the core tool listing", () => {
  it("lists a handful of tools within a pinned size, and every other tool still answers by name", async () => {
    const { client } = await withSample();
    const { tools } = await client.listTools();
    expect(tools.length).toBeLessThanOrEqual(10);
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(["find_commands", "call_command", "skill_reference", "job_status"]),
    );
    // What a model is sent (name, description, input schema), in characters as a proxy for
    // tokens: the full listing is about 59k characters (26k tokens).
    const sent = tools.map((t) => ({ n: t.name, d: t.description, s: t.inputSchema }));
    expect(JSON.stringify(sent).length).toBeLessThan(CORE_LISTING_CHARS);
    const unlisted = await client.callTool({ name: "scenario_list", arguments: {} });
    expect(unlisted.isError).toBeFalsy();
  }, 30_000);

  it("finds commands with short signatures and runs them through call_command, schema-checked", async () => {
    const { client, session } = await withSample();
    const found = await client.callTool({
      name: "find_commands",
      arguments: { query: "create a scenario" },
    });
    const top = body(found).commands[0];
    expect(top.tool).toBe("scenario_create");
    expect(top.params).toMatch(/^\{.*expectedRevision: integer.*\}$/);
    const bad = await client.callTool({
      name: "call_command",
      arguments: { command: "audit_list", params: { limt: 5 } },
    });
    expect(bad.isError).toBe(true);
    expect(body(bad).error.code).toBe("invalid_input");
    expect(body(bad).error.message).toContain('"limt". Closest: limit.');
    const before = session.revision;
    const good = await client.callTool({
      name: "call_command",
      arguments: { command: "history.list", params: {} },
    });
    expect(good.isError).toBeFalsy();
    expect(session.revision).toBe(before);
  });

  it("reaches replay export, viewer mode and workers through call_command, not new core tools", async () => {
    const dir = mkdtempSync(join(tmpdir(), "torvel-mcp-replay-"));
    const session = createSession({
      agentPolicy: policy(["write", "run", "export"], []),
      fileRoots: [dir],
    });
    await session.dispatch("sample.open", { name: "warehouse" }, { kind: "gui" });
    await session.dispatch("project.save", { path: dir }, { kind: "gui" });
    const client = await connect(session);
    const call = async (command: string, params: unknown) =>
      body(await client.callTool({ name: "call_command", arguments: { command, params } }));
    expect(await call("project_open", { path: dir, readOnly: true })).toMatchObject({
      name: "Warehouse",
    });
    const refused = await call("scenario_delete", { id: "x", expectedRevision: session.revision });
    expect(refused.error).toMatchObject({ code: "read_only", retry: "ask_user" });
    const run = await call("simulation_start", {
      replications: 1,
      horizon: { value: 1, unit: "h" },
      warmup: { value: 0, unit: "s" },
      wait: true,
    });
    const replay = await call("replay_export", { runId: run.runId, path: join(dir, "r.html") });
    expect(replay).toMatchObject({ complete: true, unplaced: [] });
    expect(await call("workers_list", {})).toMatchObject({ workers: [], runsOn: "local" });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).not.toContain("replay_export");
  });

  it("names the closest tool for a typo, called directly or through call_command", async () => {
    const { client } = await withSample();
    for (const r of [
      await client.callTool({ name: "model_inspct", arguments: {} }),
      await client.callTool({ name: "call_command", arguments: { command: "MODEL-INSPECT" } }),
    ]) {
      expect(r.isError).toBe(true);
      expect(body(r).error).toMatchObject({ code: "unknown_command" });
      expect(body(r).error.message).toContain("Closest: model_inspect.");
    }
  });
});

describe("selection and backend", () => {
  it("appends the user's selection, with names, to every reply; nothing when empty", async () => {
    const { client, session } = await withSample();
    const plain = await client.callTool({ name: "model_inspect", arguments: {} });
    expect(JSON.stringify(plain.content)).not.toContain("Selected in Torvel");
    await session.dispatch(
      "workspace.publish",
      {
        workspace: {
          view: "process",
          selection: ["proc_cutting", "q_buffer"],
          panels: [],
          scenario: "baseline",
          run: { status: "none", time: null },
        },
      },
      { kind: "gui" },
    );
    const r = await client.callTool({ name: "model_inspect", arguments: {} });
    const last = (r.content as { type: string; text: string }[]).at(-1);
    expect(last?.text).toBe(
      "[Selected in Torvel right now: Cutting (proc_cutting), Assembly buffer (q_buffer)]",
    );
    const auditBefore = session.audit.page(1000).entries.length;
    await client.callTool({ name: "skill_reference", arguments: { skill: "torvel-modeling" } });
    expect(session.audit.page(1000).entries.length).toBe(auditBefore);
  });

  it("says in the instructions whether anyone is watching", async () => {
    const { client } = await withSample();
    expect(client.getInstructions()).toContain("Backend: a local session");
  });

  it("reports version, commit and mode, read-only", async () => {
    const { client } = await withSample(...ALL);
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === "system_version")?.annotations?.readOnlyHint).toBe(true);
    const r = await client.callTool({ name: "system_version", arguments: {} });
    expect(body(r)).toMatchObject({ version: expect.any(String), mode: "local" });
    expect(body(r).commit).toMatch(process.env.CI ? /^[0-9a-f]{40}$/ : /^([0-9a-f]{40}|unknown)$/);
    expect(JSON.stringify(r.content)).toContain("This MCP server: Torvel");
    expect(client.getServerVersion()?.version).toBe(body(r).version);
  }, 30_000);
});
