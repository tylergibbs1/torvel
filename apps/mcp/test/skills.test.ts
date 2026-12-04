import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createSession, policy } from "@torvel/commands";
import { describe, expect, it } from "vitest";
import { createMcpServer, localBackend } from "../src/index.ts";
import { SKILL_NAMES, skillReference } from "../src/skills.ts";

// biome-ignore lint/suspicious/noExplicitAny: tool results are JSON the checks walk.
type Json = any;

/** Every skill file's text, from the embedded copy agents are served. */
const skillTexts = SKILL_NAMES.flatMap((skill) => {
  const main = skillReference({ skill });
  if (!main.ok) throw new Error(main.message);
  return main.files.map((file) => {
    const r = skillReference({ skill, file });
    if (!r.ok) throw new Error(r.message);
    return { skill, file, text: r.text };
  });
});

async function connect() {
  const session = createSession({ agentPolicy: policy(["write", "run", "export"], []) });
  // A variable, not a literal: the option is the full listing (every tool, not only the core).
  const options = { backend: localBackend(session), toolset: "all" as const };
  const server = await createMcpServer(options);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "skills-test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { session, client };
}

// ------------------------------------------------------------ worked examples

interface Call {
  readonly tool: string;
  readonly arguments: Record<string, unknown>;
  readonly expectError?: boolean;
}
interface Check {
  readonly path: string;
  readonly equals?: unknown;
  readonly min?: number;
  readonly max?: number;
}
interface Example {
  readonly example: string;
  readonly calls: readonly Call[];
  readonly check: readonly Check[];
}

const FENCED_JSON = /```json\n([\s\S]*?)```/g;

const examples = skillTexts.flatMap(({ skill, file, text }) =>
  [...text.matchAll(FENCED_JSON)]
    .map((m) => JSON.parse(m[1] ?? "null") as Json)
    .filter((j): j is Example => typeof j?.example === "string")
    .map((example) => ({ skill, file, example })),
);

/** `"$revision"`, `"$runId"`, ... stand for the latest such field in an earlier reply. */
function substitute(value: unknown, seen: Record<string, unknown>): unknown {
  if (typeof value === "string" && value.startsWith("$")) {
    const key = value.slice(1);
    if (!(key in seen)) throw new Error(`${value} used before any reply had ${key}`);
    return seen[key];
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, seen));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, seen)]));
  }
  return value;
}

/** The JSON objects a reply carries: structured content and every JSON text block. */
function replyObjects(result: Json): Json[] {
  const texts = (result.content as { type: string; text?: string }[]).flatMap((c) => {
    if (c.type !== "text" || c.text === undefined) return [];
    try {
      const parsed = JSON.parse(c.text);
      return typeof parsed === "object" && parsed !== null ? [parsed] : [];
    } catch {
      return [];
    }
  });
  const roots = [result.structuredContent, ...texts].filter((r) => r !== undefined);
  return [...roots, ...roots.flatMap((r) => (r.error ? [r.error] : []))];
}

/** Walks `a.b.0.c`; a step `key=value` picks the list item whose `key` is `value`. */
function walk(root: Json, path: string): unknown {
  let node = root;
  for (const step of path.split(".")) {
    if (node === undefined || node === null) return undefined;
    const pick = /^([A-Za-z]+)=(.+)$/.exec(step);
    node =
      pick && Array.isArray(node)
        ? node.find((item: Json) => String(item?.[pick[1] ?? ""]) === pick[2])
        : node[step];
  }
  return node;
}

describe("skill worked examples run as documented", () => {
  it("finds examples in every skill", () => {
    for (const skill of SKILL_NAMES) {
      expect(
        examples.some((e) => e.skill === skill),
        skill,
      ).toBe(true);
    }
  });

  for (const { skill, file, example } of examples) {
    it(`${skill}/${file}: ${example.example}`, async () => {
      const { session, client } = await connect();
      const seen: Record<string, unknown> = {};
      let last: Json[] = [];
      try {
        for (const call of example.calls) {
          const result: Json = await client.callTool({
            name: call.tool,
            arguments: substitute(call.arguments, seen) as Record<string, unknown>,
          });
          const objects = replyObjects(result);
          const said = JSON.stringify(result.content).slice(0, 600);
          expect(result.isError === true, `${call.tool}: ${said}`).toBe(call.expectError === true);
          for (const o of objects) {
            for (const key of ["revision", "runId", "experimentId", "jobId", "envId"]) {
              if (o[key] !== undefined && o[key] !== null) seen[key] = o[key];
            }
          }
          last = objects;
        }
        for (const check of example.check) {
          const value = last.map((o) => walk(o, check.path)).find((v) => v !== undefined);
          const where = `${check.path} in ${JSON.stringify(last).slice(0, 800)}`;
          if ("equals" in check) expect(value, where).toEqual(check.equals);
          if (check.min !== undefined) expect(value, where).toBeGreaterThanOrEqual(check.min);
          if (check.max !== undefined) expect(value, where).toBeLessThanOrEqual(check.max);
        }
      } finally {
        await client.close();
        await session.dispose();
      }
    }, 120_000);
  }
});

// ------------------------------------------------------ names must be real

/** Tool-like words: `<namespace>_<verb>` where the namespace is one tools use. */
function toolWords(text: string, namespaces: ReadonlySet<string>): string[] {
  return [...text.matchAll(/\b([a-z]+)_([a-z_]*[a-z])\b/g)]
    .filter((m) => namespaces.has(m[1] ?? ""))
    .map((m) => m[0]);
}

describe("skills and server instructions name only real tools and commands", () => {
  it("every tool and command they name exists", async () => {
    const { session, client } = await connect();
    try {
      const { tools } = await client.listTools();
      const toolNames = new Set(tools.map((t) => t.name));
      const commands = new Set(session.commands.map((c) => c.name));
      for (const c of commands) toolNames.add(c.replaceAll(".", "_"));
      // Namespaces of every tool, plus those the server's own tools use, so a
      // misspelt or removed `find_*`, `job_*` or `system_*` name is still caught.
      const namespaces = new Set([
        ...[...toolNames].map((n) => n.split("_")[0] ?? ""),
        "find",
        "call",
        "skill",
        "job",
        "system",
      ]);
      const sources = [
        ...skillTexts.map((s) => ({ where: `${s.skill}/${s.file}`, text: s.text })),
        { where: "server instructions", text: client.getInstructions() ?? "" },
      ];
      expect(sources.at(-1)?.text).not.toBe("");
      for (const { where, text } of sources) {
        for (const word of toolWords(text, namespaces)) {
          expect(toolNames.has(word), `${where} names ${word}`).toBe(true);
        }
        for (const m of text.matchAll(/"command":\s*"([^"]+)"/g)) {
          expect(commands.has(m[1] ?? ""), `${where} names command ${m[1]}`).toBe(true);
        }
      }
    } finally {
      await client.close();
      await session.dispose();
    }
  });

  it("the scan itself catches a name that does not exist", () => {
    const namespaces = new Set(["model"]);
    expect(toolWords("call `model_aply {ops}` then model_apply", namespaces)).toEqual([
      "model_aply",
      "model_apply",
    ]);
  });
});

// -------------------------------------------------------- skill_reference

describe("skill_reference", () => {
  it("serves SKILL.md by default and lists the skill's files", () => {
    const r = skillReference({ skill: "torvel-modeling" });
    expect(r.ok && r.file).toBe("SKILL.md");
    expect(r.ok && r.text).toMatch(/^---\nname: torvel-modeling\n/);
    expect(r.ok && r.files).toContain("reference.md");
    const template = skillReference({
      skill: "torvel-reporting",
      file: "reference/report-template.md",
    });
    expect(template.ok).toBe(true);
  });

  it("refuses unknown skills and files, naming the valid ones, and never takes a path", () => {
    const skill = skillReference({ skill: "../../.env" });
    expect(skill).toEqual({ ok: false, message: expect.stringContaining("torvel-modeling") });
    const file = skillReference({ skill: "torvel-modeling", file: "../../../package.json" });
    expect(file).toEqual({ ok: false, message: expect.stringContaining("reference.md") });
  });

  it("is served from memory: the module reads no files", () => {
    for (const name of ["skills.ts", "skills.generated.ts"]) {
      const source = readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
      expect(source, name).not.toMatch(/from "node:(fs|path)/);
    }
  });

  it("keeps each SKILL.md short enough to read in one call", () => {
    for (const s of skillTexts.filter((t) => t.file === "SKILL.md")) {
      expect(s.text.length, s.skill).toBeLessThan(3600);
    }
  });

  it("is a read-only tool that answers without a backend call", async () => {
    const { session, client } = await connect();
    try {
      const { tools } = await client.listTools();
      expect(tools.find((t) => t.name === "skill_reference")?.annotations?.readOnlyHint).toBe(true);
      const before = session.audit.page(1000).entries.length;
      const r: Json = await client.callTool({
        name: "skill_reference",
        arguments: { skill: "torvel-experiments" },
      });
      expect(r.isError).not.toBe(true);
      expect(JSON.stringify(r.content)).toContain("name: torvel-experiments");
      expect(session.audit.page(1000).entries.length).toBe(before);
    } finally {
      await client.close();
      await session.dispose();
    }
  });
});
