import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ErrorCode as RpcError } from "@modelcontextprotocol/sdk/types.js";
import { createSession, policy } from "@torvel/commands";
import { ErrorCode } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { createMcpServer, localBackend } from "../src/index.ts";

/** Values an agent (or a prompt injection) might put in any field. */
const HOSTILE: readonly unknown[] = [
  null,
  1e308,
  -1e308,
  "../../../etc/passwd",
  "1/0",
  { nested: { deeper: [null, { x: "\u0000" }] } },
];

/** Tools that would wait on purpose: approvals never come in a test, jobs are stopped instead. */
const SKIP = new Set(["approval_withdraw"]);

describe("hostile arguments", () => {
  it("every tool answers every hostile value in every field with a well-formed error or result", async () => {
    const root = mkdtempSync(join(tmpdir(), "torvel-hostile-"));
    const session = createSession({
      agentPolicy: policy(["write", "run", "export"], []),
      fileRoots: [root],
    });
    await session.dispatch("sample.open", { name: "production-line" }, { kind: "gui" });
    const server = await createMcpServer({
      backend: localBackend(session),
      toolset: "all",
      waitLimitMs: 2_000,
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "hostile", version: "1.0.0" });
    await Promise.all([server.connect(a), client.connect(b)]);
    const { tools } = await client.listTools();
    let calls = 0;
    try {
      for (const tool of tools.filter((t) => !SKIP.has(t.name))) {
        const fields = Object.keys((tool.inputSchema.properties as object | undefined) ?? {});
        for (const field of fields.length > 0 ? fields : ["unexpected"]) {
          for (const value of HOSTILE) {
            calls++;
            const where = `${tool.name}.${field} = ${JSON.stringify(value)}`;
            try {
              const r = await client.callTool({ name: tool.name, arguments: { [field]: value } });
              if (r.isError) {
                const text = (r.content as { text?: string }[])[0]?.text ?? "";
                const code = (JSON.parse(text) as { error?: { code?: string } }).error?.code;
                expect(ErrorCode.options, where).toContain(code);
                expect(code, where).not.toBe("internal");
              }
            } catch (err) {
              // A protocol-level refusal of the arguments is a well-formed answer too.
              expect((err as { code?: number }).code, `${where}: ${String(err)}`).toBe(
                RpcError.InvalidParams,
              );
            }
          }
        }
      }
    } finally {
      session.jobs.cancelAll();
      await client.close();
      await session.dispose();
    }
    // Guard against passing by enumerating nothing.
    expect(calls).toBeGreaterThan(tools.length * 5);
  }, 120_000);
});
