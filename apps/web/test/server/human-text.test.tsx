import { diffProjects } from "@torvel/commands";
import { DIFF_COLLECTIONS } from "@torvel/commands/wire";
import {
  Dashboard,
  Dataset,
  Layout,
  Project,
  Statistic,
  Table,
  ViewerParameter,
} from "@torvel/contracts";
import { loadSample } from "@torvel/fixtures";
import { TooltipProvider } from "@torvel/ui";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { modelNames, NO_NAMES, valueText } from "../../src/data/human-text.ts";
import { diffRows } from "../../src/data/server/activity.ts";
import type { ServerClient } from "../../src/data/server/client.ts";
import { ServerWorkspaceSource } from "../../src/data/server/server-source.ts";
import type { AgentActivity } from "../../src/data/types.ts";
import { diffLine } from "../../src/workspace/agent/approval-toasts.tsx";
import { DiffList } from "../../src/workspace/agent/DiffList.tsx";
import { connect, startTestServer, type TestServer } from "./harness.ts";

let server: TestServer | null = null;
let client: ServerClient | null = null;
afterEach(async () => {
  client?.close();
  await server?.stop();
  server = null;
  client = null;
});

/**
 * What a model id or contract word looks like on screen: `proc_cutting`, `c_delay_rework_q_buffer`,
 * `processTime`, `processor "…"`. None of these may reach a user.
 */
const ID_LIKE = [
  /\b[a-z]+_[a-z0-9_]+\b/,
  /\b[a-z]+[A-Z][A-Za-z]*\b/,
  /\b(processor|transportLink|resourcePool|router)\b/,
];
const leaks = (text: string) =>
  ID_LIKE.filter((re) => re.test(text)).map((re) => text.match(re)?.[0]);

const visible = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

async function setup() {
  server = await startTestServer();
  client = connect(server.endpoint);
  const source = new ServerWorkspaceSource(client);
  const loaded = await source.loadProject();
  return { server, source, loaded };
}

function until<T>(subscribe: (l: (v: T) => void) => () => void, ok: (v: T) => boolean): Promise<T> {
  return new Promise((resolve) => {
    const off = subscribe((v) => {
      if (!ok(v)) return;
      queueMicrotask(() => off());
      resolve(v);
    });
  });
}

describe("model words on screen, never ids", () => {
  it("reads every contract unit as a quantity, fluid amounts and rates too", () => {
    // The diff once listed only time, length and speed units, so a tank's capacity read
    // "value 1500, unit L"; the list now comes from the contract's unit enums.
    for (const [v, text] of [
      [{ value: 1500, unit: "L" }, "1500 L"],
      [{ value: 2, unit: "t" }, "2 t"],
      [{ value: 4, unit: "L/s" }, "4 L/s"],
      [{ value: 30, unit: "m/min" }, "30 m/min"],
      [{ value: 5, unit: "mm" }, "5 mm"],
    ] as const)
      expect(valueText(v, NO_NAMES)).toBe(text);
  });

  it("Problems messages for a broken sample name blocks, not ids or contract kinds", async () => {
    const { source, loaded } = await setup();
    const doc = loaded.document;
    // Keep only the router's own outputs (the editor will not save a router without them), so
    // the server reports the rest: unconnected outputs, blocks nothing reaches.
    const broken = {
      ...doc,
      connections: doc.connections.filter((c) => doc.blocks[c.from]?.kind === "router"),
    };
    const problems = await source.validate(broken);
    expect(problems.length).toBeGreaterThan(3);
    for (const p of problems) expect(leaks(p.message), p.message).toEqual([]);
  });

  it("agent diffs and approval toasts read in block names, field labels and units", async () => {
    const { source, server } = await setup();
    const agents = source.agents;
    await agents.createToken("claude", ["read", "write"], ["write"]);
    await source.getAgentActivity();
    const pending = until<readonly AgentActivity[]>(
      (l) => agents.subscribeActivity(l),
      (a) => a.some((x) => x.status === "proposed"),
    );
    const doc = server.session.requireDoc().files.project.model;
    const rework = doc.connections.find((c) => c.from === "delay_rework") ?? doc.connections[0];
    if (rework === undefined) throw new Error("sample changed");
    void server.session
      .dispatch(
        "model.apply",
        {
          expectedRevision: server.session.revision,
          ops: [
            { op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 },
            {
              op: "set_parameter",
              objectId: "proc_cutting",
              path: ["processTime"],
              value: { kind: "triangular", min: 2, mode: 3, max: 5, unit: "min" },
            },
            { op: "disconnect", id: rework.id },
          ],
        },
        { kind: "mcp", client: "claude" },
      )
      .catch(() => null);
    const proposal = (await pending).find((a) => a.status === "proposed");
    if (proposal === undefined) throw new Error("no proposal");
    expect(proposal.diff).toContainEqual(
      expect.objectContaining({ object: "Assembly", field: "Servers", before: "2", after: "3" }),
    );
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <DiffList rows={proposal.diff} />
      </TooltipProvider>,
    );
    const text = `${visible(html)} ${diffLine([proposal], 10)}`;
    expect(text).toContain("triangular(2, 3, 5) min");
    expect(text).toContain("→");
    expect(leaks(text), text).toEqual([]);
  });

  it("an agent's new scenario shows what it changes, not only its name", async () => {
    const { source, server } = await setup();
    const agents = source.agents;
    await agents.createToken("claude", ["read", "write"], ["write"]);
    await source.getAgentActivity();
    const pending = until<readonly AgentActivity[]>(
      (l) => agents.subscribeActivity(l),
      (a) => a.some((x) => x.status === "proposed"),
    );
    void server.session
      .dispatch(
        "scenario.create",
        {
          expectedRevision: server.session.revision,
          scenario: {
            id: "peak_third",
            name: "Peak demand, third assembly station",
            patches: [{ objectId: "proc_assembly", path: ["capacity"], value: 3 }],
          },
        },
        { kind: "mcp", client: "claude" },
      )
      .catch(() => null);
    const proposal = (await pending).find((a) => a.status === "proposed");
    if (proposal === undefined) throw new Error("no proposal");
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <DiffList rows={proposal.diff} />
      </TooltipProvider>,
    );
    for (const text of [visible(html), diffLine([proposal], 10)]) {
      expect(text).toContain("Peak demand, third assembly station");
      expect(text).toMatch(/Assembly · Servers\s*2\s*→\s*(to\s*)?3/);
      expect(leaks(text), text).toEqual([]);
    }
  });

  it("every kind of item an agent can add or remove shows what it holds, not just its name", () => {
    const sample = loadSample("production-line");
    // demand-line carries every dynamics part; warehouse has none.
    const rates = Table.parse({
      id: "rates",
      name: "Rates",
      columns: [{ name: "per_hour", type: "number" }],
      rows: [[60]],
    });
    const full = {
      project: {
        ...sample.project,
        model: {
          ...sample.project.model,
          tables: [rates],
          datasets: [Dataset.parse({ id: "queue", name: "Queue", expr: 'contents("q_raw")' })],
          statistics: [Statistic.parse({ kind: "level", id: "wip", name: "WIP", value: "wip()" })],
        },
        dashboards: [
          Dashboard.parse({
            id: "main",
            name: "Main",
            items: [{ id: "queue", chart: { kind: "timePlot", datasets: ["queue"] } }],
          }),
        ],
        viewerParameters: [
          ViewerParameter.parse({
            id: "operators",
            label: "Assembly operators",
            objectId: "pool_operators",
            path: ["capacity"],
            range: { kind: "number", min: 1, max: 6, integer: true },
          }),
        ],
      },
      layout: sample.layout,
      dynamics: loadSample("demand-line").dynamics,
    };
    const empty = {
      project: Project.parse({
        schemaVersion: 1,
        name: "Empty",
        model: {},
        runSettings: sample.project.runSettings,
      }),
      layout: Layout.parse({ schemaVersion: 1, units: "m" }),
      dynamics: loadSample("warehouse").dynamics,
    };
    const names = modelNames(sample.project.model);
    for (const [diff, change] of [
      [diffProjects(empty, full), "added"],
      [diffProjects(full, empty), "removed"],
    ] as const) {
      const collections = new Set(diff.entries.map((e) => e.collection));
      // The sample must exercise every collection, or this guard would skip one silently.
      expect([...collections].sort()).toEqual([...DIFF_COLLECTIONS].sort());
      for (const row of diffRows(diff, names)) {
        if (row.change !== change) continue;
        // A connection is its ends, and its name already says them: "Rework → Assembly".
        if (row.subject === "connection") {
          expect(row.object).toContain("→");
          continue;
        }
        expect(row.contents.length, `${row.subject} ${row.object}`).toBeGreaterThan(0);
        for (const c of row.contents) {
          expect(c.after, `${row.subject} ${row.object} ${c.field}`).not.toBe("");
          expect(leaks(`${c.field} ${c.after}`), `${row.subject} ${c.field}`).toEqual([]);
        }
      }
    }
  });
});
