import { describe, expect, it } from "vitest";
import type { Block, Connection, ModelDocument } from "../src/data/types.ts";
import { layeredDiagram } from "../src/workspace/process/auto-layout.ts";
import { NODE_H, NODE_W, ROUTER_LABEL_GAP } from "../src/workspace/process/geometry.ts";

type Spec = Pick<ModelDocument, "order" | "blocks" | "connections">;

/** The server's production line: a main line, a three-way quality split and a rework loop. */
function productionLine(): Spec {
  const kinds: [string, Block["kind"]][] = [
    ["src", "source"],
    ["q_raw", "queue"],
    ["cut", "processor"],
    ["buf", "queue"],
    ["ops", "resourcePool"],
    ["asm", "processor"],
    ["ins", "processor"],
    ["route", "router"],
    ["rework", "delay"],
    ["shipped", "sink"],
    ["scrap", "sink"],
  ];
  const blocks = Object.fromEntries(
    kinds.map(([id, kind]) => [
      id,
      {
        id,
        kind,
        name: id,
        ...(kind === "processor"
          ? { resources: id === "asm" ? [{ pool: "ops", units: 1 }] : [] }
          : {}),
      } as unknown as Block,
    ]),
  );
  const c = (from: string, to: string, fromPort = "out"): Connection =>
    ({ id: `${from}-${to}`, from, fromPort, to }) as Connection;
  return {
    order: kinds.map(([id]) => id) as unknown as ModelDocument["order"],
    blocks,
    connections: [
      c("src", "q_raw"),
      c("q_raw", "cut"),
      c("cut", "buf"),
      c("buf", "asm"),
      c("asm", "ins"),
      c("ins", "route"),
      c("route", "shipped", "outT"),
      c("route", "rework", "outF"),
      c("route", "scrap", "outF"),
      c("rework", "buf"),
    ],
  };
}

const overlaps = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.abs(a.x - b.x) < NODE_W && Math.abs(a.y - b.y) < NODE_H;

describe("flowchart auto-layout", () => {
  const doc = productionLine();
  const at = layeredDiagram(doc);
  const p = (id: string) => {
    const v = at[id];
    if (!v) throw new Error(`${id} not placed`);
    return v;
  };

  it("keeps the main line on one row, reading left to right", () => {
    const main = ["src", "q_raw", "cut", "buf", "asm", "ins", "route", "shipped"];
    for (const id of main) expect(p(id).y).toBe(p("src").y);
    for (let i = 1; i < main.length; i++)
      expect(p(main[i] as string).x).toBeGreaterThan(p(main[i - 1] as string).x);
  });

  it("puts branches off the main line on their own rows, never behind their source", () => {
    for (const id of ["rework", "scrap"]) {
      expect(p(id).y).not.toBe(p("src").y);
      expect(p(id).x).toBeGreaterThan(p("route").x);
    }
  });

  it("puts a resource pool under the block that seizes it", () => {
    expect(p("ops").x).toBe(p("asm").x);
    expect(p("ops").y).toBeGreaterThan(p("asm").y);
  });

  it("never stacks two cards on each other", () => {
    const ids = Object.keys(at);
    expect(ids).toHaveLength(doc.order.length);
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++)
        expect(overlaps(p(ids[i] as string), p(ids[j] as string))).toBe(false);
  });

  it("survives cycles and disconnected blocks", () => {
    const loop: Spec = {
      order: ["a", "b", "lone"] as unknown as ModelDocument["order"],
      blocks: {
        a: { id: "a", kind: "queue", name: "a" },
        b: { id: "b", kind: "processor", name: "b", resources: [] },
        lone: { id: "lone", kind: "sink", name: "lone" },
      } as unknown as ModelDocument["blocks"],
      connections: [
        { id: "1", from: "a", fromPort: "out", to: "b" },
        { id: "2", from: "b", fromPort: "out", to: "a" },
      ] as unknown as Connection[],
    };
    const out = layeredDiagram(loop);
    expect(Object.keys(out).sort()).toEqual(["a", "b", "lone"]);
    expect(out.b?.x).toBeGreaterThan(out.a?.x ?? Number.NaN);
  });
});

describe("flowchart column spacing", () => {
  const doc = productionLine();
  const at = layeredDiagram(doc);
  const x = (id: string) => at[id]?.x ?? Number.NaN;

  it("leaves a 32–40px gap between columns on the main line", () => {
    for (const [a, b] of [
      ["src", "q_raw"],
      ["q_raw", "cut"],
      ["asm", "ins"],
      ["ins", "route"],
    ] as const) {
      const gap = x(b) - x(a) - NODE_W;
      expect(gap).toBeGreaterThanOrEqual(32);
      expect(gap).toBeLessThanOrEqual(40);
    }
  });

  it("keeps room for a router's branch label after the router's column", () => {
    expect(x("shipped") - x("route") - NODE_W).toBeGreaterThanOrEqual(ROUTER_LABEL_GAP);
  });
});
