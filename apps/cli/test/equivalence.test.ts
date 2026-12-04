import { execFile } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createSession, policy } from "@torvel/commands";
import { createMcpServer, localBackend, toolName } from "@torvel/mcp";
import { describe, expect, it } from "vitest";
import { resolveRefs } from "../src/script.ts";

const BIN = fileURLToPath(new URL("../bin/torvel.js", import.meta.url));
const run = promisify(execFile);

/** One fixture, expressed once, run through every surface. */
const STEPS = [
  { command: "sample.open", input: { name: "production-line" } },
  { command: "model.validate", input: {} },
  {
    command: "model.apply",
    input: {
      expectedRevision: 1,
      ops: [
        { op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 },
        {
          op: "add_object",
          object: {
            id: "q_spare",
            name: "Spare buffer",
            kind: "Buffer",
            capacity: { kind: "unbounded" },
          },
        },
        { op: "disconnect", from: "conv_to_assembly", to: "q_buffer" },
        { op: "connect", from: "conv_to_assembly", to: "q_spare" },
        { op: "connect", from: "q_spare", to: "q_buffer" },
      ],
    },
  },
  {
    command: "scenario.create",
    input: {
      expectedRevision: 2,
      scenario: {
        id: "cap4",
        name: "Four",
        patches: [{ objectId: "proc_assembly", path: ["capacity"], value: 4 }],
      },
    },
  },
  {
    command: "simulation.start",
    input: {
      scenario: "cap4",
      replications: 3,
      seed: 42,
      horizon: { value: 48, unit: "h" },
      warmup: { value: 0, unit: "s" },
      wait: true,
    },
  },
  // Explicit format: MCP defaults agents to concise results, the CLI and GUI to detailed.
  { command: "results.get", input: { runId: { $ref: "4.runId" }, responseFormat: "detailed" } },
  { command: "history.undo", input: { expectedRevision: 3 } },
  { command: "project.get", input: {} },
];

const VOLATILE = new Set(["runId", "jobId", "at"]);

/** Drops ids and timestamps that legitimately differ between sessions. */
function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([k]) => !VOLATILE.has(k))
      .map(([k, v]) => [k, normalize(v)]),
  );
}

async function viaRegistry(): Promise<unknown[]> {
  const session = createSession();
  const outputs: unknown[] = [];
  for (const step of STEPS) {
    const r = await session.dispatch(step.command, resolveRefs(step.input, outputs), {
      kind: "cli",
    });
    if (!r.ok) throw new Error(`${step.command}: ${r.error.message}`);
    outputs.push(r.output);
  }
  await session.dispose();
  return outputs;
}

async function viaCli(): Promise<unknown[]> {
  const dir = await mkdtemp(join(tmpdir(), "torvel-eq-"));
  const file = join(dir, "script.json");
  await writeFile(file, JSON.stringify(STEPS));
  const { stdout } = await run(process.execPath, [BIN, "script", file, "--json"]);
  return JSON.parse(stdout) as unknown[];
}

async function viaMcp(): Promise<unknown[]> {
  const session = createSession({ agentPolicy: policy(["write", "run"]) });
  const server = await createMcpServer({ backend: localBackend(session) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "equivalence", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  // Listing tools first makes the SDK client validate every structuredContent against its outputSchema.
  await client.listTools();
  const outputs: unknown[] = [];
  for (const step of STEPS) {
    const r = await client.callTool({
      name: toolName(step.command),
      arguments: resolveRefs(step.input, outputs) as Record<string, unknown>,
    });
    const text = (r.content as { type: string; text: string }[])[0]?.text ?? "null";
    if (r.isError) throw new Error(`${step.command}: ${text}`);
    expect(r.structuredContent).toEqual(JSON.parse(text));
    outputs.push(r.structuredContent);
  }
  await client.close();
  await session.dispose();
  return outputs;
}

describe("cross-surface equivalence", () => {
  it("registry, CLI subprocess and MCP client produce identical outputs and manifests", async () => {
    const [direct, cli, mcp] = await Promise.all([viaRegistry(), viaCli(), viaMcp()]);
    expect(direct).toHaveLength(STEPS.length);
    expect(normalize(cli)).toEqual(normalize(direct));
    expect(normalize(mcp)).toEqual(normalize(direct));
    const manifest = (direct[5] as { manifest: { seeds: number[]; scenario: string } }).manifest;
    expect(manifest).toMatchObject({ scenario: "cap4", seeds: [42, 43, 44] });
  }, 60_000);
});
