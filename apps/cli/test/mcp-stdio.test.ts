import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";

const BIN = fileURLToPath(new URL("../bin/torvel.js", import.meta.url));

describe("torvel mcp over stdio", () => {
  it("starts, lists the core tools and honours --allow", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [BIN, "mcp", "--allow", "write"],
    });
    const client = new Client({ name: "stdio-test", version: "1.0.0" });
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain("find_commands");
    expect(tools.length).toBeLessThanOrEqual(10);
    const opened = await client.callTool({ name: "sample_open", arguments: { name: "warehouse" } });
    expect(opened.isError).toBeFalsy();
    const run = await client.callTool({ name: "simulation_start", arguments: {} });
    expect(run.isError).toBe(true);
    await client.close();
  }, 30_000);

  it("lists every command with --all-tools", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [BIN, "mcp", "--all-tools"],
    });
    const client = new Client({ name: "stdio-test", version: "1.0.0" });
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(30);
    await client.close();
  }, 30_000);
});
