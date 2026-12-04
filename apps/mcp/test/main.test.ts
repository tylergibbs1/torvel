import { mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mcpConfig } from "../src/index.ts";

const config = (argv: string[], env: Record<string, string> = {}) => {
  const warnings: string[] = [];
  const c = mcpConfig(argv, env, (l) => warnings.push(l));
  return { c, warnings };
};

describe("torvel mcp start-up", () => {
  it("has no explicit roots by default (the project and a scratch folder only)", () => {
    expect(config([]).c).toMatchObject({ kind: "local", roots: [], toolset: "core" });
  });

  it("refuses / and the home folder as roots", () => {
    expect(() => config(["--root", "/"])).toThrow(/filesystem root/);
    expect(() => config(["--root", homedir()])).toThrow(/home folder/);
  });

  it("skips a missing root with a warning, or fails with --require-root", () => {
    const missing = join(tmpdir(), "torvel-missing-root");
    const { c, warnings } = config(["--root", missing]);
    expect(c).toMatchObject({ roots: [] });
    expect(warnings[0]).toContain(`skipping --root ${missing}`);
    expect(() => config(["--root", missing, "--require-root"])).toThrow(/does not exist/);
  });

  it("keeps an existing root", () => {
    const dir = mkdtempSync(join(tmpdir(), "torvel-root-"));
    expect(config(["--root", dir]).c).toMatchObject({ roots: [dir] });
  });

  it("lists every tool with --all-tools or TORVEL_MCP_ALL_TOOLS=1", () => {
    expect(config(["--all-tools"]).c).toMatchObject({ toolset: "all" });
    expect(config([], { TORVEL_MCP_ALL_TOOLS: "1" }).c).toMatchObject({ toolset: "all" });
  });
});
