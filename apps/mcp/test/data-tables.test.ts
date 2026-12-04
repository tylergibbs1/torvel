import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createSession, policy } from "@torvel/commands";
import { describe, expect, it } from "vitest";
import { xlsx } from "../../../packages/persistence/test/fixtures/xlsx.ts";
import { createMcpServer, localBackend } from "../src/index.ts";

// Tables through MCP: import a CSV (dry run, then for real), drive a Table source and a
// Service time expression from it, run, export the table and fit a distribution to a column.

// biome-ignore lint/suspicious/noExplicitAny: tool results are JSON the assertions inspect.
type Json = any;

async function setup() {
  const root = mkdtempSync(join(tmpdir(), "torvel-tables-"));
  const session = createSession({
    agentPolicy: policy(["write", "run", "export"], []),
    fileRoots: [root],
  });
  await session.dispatch("project.new", { name: "Tables" }, { kind: "gui" });
  const server = await createMcpServer({ backend: localBackend(session), toolset: "all" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "tables", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Json> => {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as { text?: string }[])[0]?.text ?? "null";
    if (r.isError) throw new Error(`${name}: ${text}`);
    return r.structuredContent ?? JSON.parse(text);
  };
  const revision = async () => (await call("project_info")).revision;
  return { root, call, revision };
}

const ORDERS = "Arrival (s),SKU,Qty\n0.5,a,2\n1.25,b,3\n4,a,1\n";

describe("data tools", () => {
  it("import with a dry run, run a model that reads the table, export and fit", async () => {
    const { root, call, revision } = await setup();
    writeFileSync(join(root, "orders.csv"), ORDERS);
    const columns = [
      { from: "Arrival (s)", name: "at", type: "duration", unit: "s" },
      { from: "sku", name: "sku", type: "enum", values: ["a", "b"] },
      { from: "Qty", name: "qty", type: "number" },
    ];

    const dry = await call("data_import_table", {
      expectedRevision: await revision(),
      path: join(root, "orders.csv"),
      id: "orders",
      columns,
      dryRun: true,
    });
    expect(dry).toMatchObject({ applied: false, report: { rows: 3, ignored: [], issues: [] } });
    expect(dry.report.preview[1]).toEqual([1.25, "b", 3]);

    writeFileSync(join(root, "bad.csv"), "Arrival (s),SKU,Qty\nsoon,c,2\n");
    const bad = await call("data_import_table", {
      expectedRevision: await revision(),
      path: join(root, "bad.csv"),
      id: "orders",
      columns,
      dryRun: true,
    });
    expect(bad.report.issues.map((i: Json) => i.message)).toEqual([
      'Row 2, at: "soon" needs a duration >= 0',
      'Row 2, sku: "c" needs one of a, b',
    ]);

    const done = await call("data_import_table", {
      expectedRevision: await revision(),
      path: join(root, "orders.csv"),
      id: "orders",
      columns,
    });
    expect(done.applied).toBe(true);
    expect((await call("model_inspect")).tables).toEqual([
      {
        id: "orders",
        name: "orders",
        columns: ["at (duration)", "sku (enum)", "qty (number)"],
        rows: 3,
      },
    ]);

    await call("model_apply", {
      expectedRevision: await revision(),
      ops: [
        {
          op: "add_entity_type",
          entityType: {
            id: "order",
            name: "Order",
            attributes: {
              sku: { type: "string", default: "" },
              qty: { type: "number", default: 0 },
            },
          },
        },
        {
          op: "add_object",
          object: {
            kind: "tableSource",
            id: "src",
            name: "Orders",
            entityType: "order",
            arrivals: {
              kind: "trace",
              table: "orders",
              at: "at",
              assign: [
                { attribute: "sku", column: "sku" },
                { attribute: "qty", column: "qty" },
              ],
            },
          },
        },
        {
          op: "add_object",
          object: {
            kind: "processor",
            id: "pack",
            name: "Pack",
            processTime: { kind: "expression", expr: "qty * 1 s", unit: "s" },
          },
        },
        { op: "add_object", object: { kind: "sink", id: "exit", name: "Exit" } },
        { op: "connect", from: "src", to: "pack" },
        { op: "connect", from: "pack", to: "exit" },
      ],
    });
    expect((await call("model_validate")).ok).toBe(true);
    const run = await call("simulation_start", {
      horizon: { value: 10, unit: "s" },
      replications: 1,
      wait: true,
    });
    const r = await call("results_get", { runId: run.runId, responseFormat: "concise" });
    // 0.5-2.5 s, 2.5-5.5 s (waited 1.25 s), 5.5-6.5 s (waited 1.5 s).
    expect(r.system.completions.mean).toBe(3);

    const out = await call("data_export_table", {
      id: "orders",
      path: join(root, "orders-out.csv"),
    });
    expect(out.csv).toBe("at,sku,qty\r\n0.5,a,2\r\n1.25,b,3\r\n4,a,1\r\n");
    expect(readFileSync(join(root, "orders-out.csv"), "utf8")).toBe(out.csv);

    const fit = await call("data_fit_distribution", { table: "orders", column: "at" });
    expect(fit.n).toBe(3);
    expect(fit.fits.map((f: Json) => f.family).sort()).toEqual([
      "erlang",
      "exponential",
      "lognormal",
      "triangular",
      "uniform",
    ]);
    expect(fit.fits.find((f: Json) => f.family === "exponential").distribution).toEqual({
      kind: "exponential",
      mean: 5.75 / 3,
      unit: "s",
    });
    expect(fit.empirical).toEqual({ kind: "empirical", values: [0.5, 1.25, 4], unit: "s" });
    expect(fit.method).toContain("Law");
  });

  it("import one sheet of an .xlsx workbook", async () => {
    const { root, call, revision } = await setup();
    writeFileSync(
      join(root, "plan.xlsx"),
      xlsx({
        Cover: [["Weekly plan"]],
        Rates: [
          ["From (h)", "Per hour"],
          [0, 60],
          [0.5, 240],
        ],
      }),
    );
    const done = await call("data_import_table", {
      expectedRevision: await revision(),
      path: join(root, "plan.xlsx"),
      sheet: "Rates",
      id: "rates",
    });
    expect(done.report).toMatchObject({ rows: 2, issues: [] });
    expect((await call("model_inspect")).tables).toEqual([
      { id: "rates", name: "rates", columns: ["from_h (number)", "per_hour (number)"], rows: 2 },
    ]);
    await expect(
      call("data_import_table", {
        expectedRevision: await revision(),
        path: join(root, "plan.xlsx"),
        sheet: "Missing",
        id: "other",
      }),
    ).rejects.toThrow(/no sheet .{0,2}Missing/);
  });
});
