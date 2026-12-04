import { readFile } from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createSession } from "@torvel/commands";
import { createMcpServer, localBackend } from "@torvel/mcp";
import { describe, expect, it } from "vitest";
import { EXIT, runCli } from "../src/index.ts";

const DOC = new URL("../../../docs/DESIGN.md", import.meta.url);

async function cli(...argv: string[]) {
  const out: string[] = [];
  const code = await runCli(argv, { out: (t) => out.push(t), err: () => {}, terminal: true });
  return { code, out: out.join("\n") };
}

async function mcpResource(uri: string) {
  const server = await createMcpServer({ backend: localBackend(createSession()) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-agent", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const { resources } = await client.listResources();
  const { contents } = await client.readResource({ uri });
  await client.close();
  return { listed: resources.find((r) => r.uri === uri), content: contents[0] };
}

describe("design system surfaces", () => {
  it("serves docs/DESIGN.md byte for byte over MCP and the CLI", async () => {
    const doc = await readFile(DOC, "utf8");
    const { listed, content } = await mcpResource("torvel://design");
    const printed = await cli("design");

    expect(listed?.mimeType).toBe("text/markdown");
    expect(content).toMatchObject({ mimeType: "text/markdown" });
    expect(printed.code).toBe(EXIT.ok);
    expect((content as { text: string }).text).toBe(doc);
    expect(printed.out).toBe(doc);
  });

  it("adds the frontmatter as JSON with --json", async () => {
    const { code, out } = await cli("design", "--json");
    const parsed = JSON.parse(out) as { markdown: string; tokens: Record<string, unknown> };
    expect(code).toBe(EXIT.ok);
    expect(parsed.markdown).toBe(await readFile(DOC, "utf8"));
    expect(parsed.tokens).toMatchObject({ version: "alpha", name: "Torvel" });
    expect(Object.keys(parsed.tokens)).toEqual(
      expect.arrayContaining(["colors", "typography", "rounded", "spacing", "components"]),
    );
  });
});
