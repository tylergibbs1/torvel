import { readFileSync } from "node:fs";
import { colors } from "@torvel/ui";
import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import { addBlock, updateBlock } from "../src/state/document-ops.ts";
import { IDLE } from "../src/workspace/canvas/interaction-state.ts";
import { nextBlock } from "../src/workspace/process/flow-keyboard.ts";
import { detailCardShown, flowEdges, flowNodes } from "../src/workspace/process/flow-nodes.ts";

const doc = sampleDocument();
const ids = doc.order;

describe("flowchart nodes", () => {
  it("draws the dragged blocks above every other block", () => {
    const dragged = ids[3] as string;
    const nodes = flowNodes(doc, new Set([dragged]), new Map(), [dragged]);
    const z = (id: string) => nodes.find((n) => n.id === id)?.zIndex ?? 0;
    for (const id of ids) if (id !== dragged) expect(z(dragged)).toBeGreaterThan(z(id));
  });

  it("gives block cards an opaque fill, so nothing (hatch included) shows through a dragged card", () => {
    const src = readFileSync(
      new URL("../src/workspace/process/BlockNode.tsx", import.meta.url),
      "utf8",
    );
    expect(src).toMatch(/rounded-panel bg-surface-2 /);
    for (const theme of ["dark", "light"] as const)
      expect(colors[theme]["surface-2"]).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("hides the hover detail card while anything is being dragged", () => {
    const shown = { hovered: true, selected: false, renaming: false };
    expect(detailCardShown(shown, IDLE)).toBe(true);
    expect(detailCardShown(shown, { kind: "moving", ids: ["a"] })).toBe(false);
    expect(detailCardShown(shown, { kind: "connecting", from: "a" })).toBe(false);
  });

  // Selecting opens Properties on that block, so a card would repeat it (and one per block in a
  // multi-selection would cover the diagram).
  it("shows the detail card on hover only, never for a selected block", () => {
    expect(detailCardShown({ hovered: false, selected: true, renaming: false }, IDLE)).toBe(false);
    expect(detailCardShown({ hovered: true, selected: true, renaming: false }, IDLE)).toBe(false);
    expect(detailCardShown({ hovered: true, selected: false, renaming: false }, IDLE)).toBe(true);
  });
});

describe("flowchart accessibility", () => {
  it("makes each block a named toggle button with kind and live state", () => {
    const [first] = ids;
    const nodes = flowNodes(
      doc,
      new Set([first as string]),
      new Map([[first as string, "busy"]]),
      [],
    );
    const node = nodes.find((n) => n.id === first);
    expect(node?.ariaRole).toBe("button");
    expect(node?.ariaLabel).toBe(`${doc.blocks[first as string]?.name}, Source, Busy`);
    expect(node?.domAttributes?.["aria-pressed"]).toBe(true);
    expect(nodes.find((n) => n.id !== first)?.domAttributes?.["aria-pressed"]).toBe(false);
  });

  it("names connectors with block names, never ids, and router branches with their share", () => {
    const edges = flowEdges(doc, new Set());
    for (const e of edges) {
      expect(e.ariaLabel).toBeTruthy();
      expect(e.ariaLabel).not.toMatch(/\b[a-z]+_[a-z0-9_]+\b/);
    }
    expect(edges.some((e) => /, (True|False) \d+%$/.test(e.ariaLabel ?? ""))).toBe(true);
  });

  it("links a fleet to the Fleet Transport it carries for, once the fleet is chosen", () => {
    const fleet = addBlock(doc, "fleet", { x: 0, y: 400 });
    const carry = addBlock(fleet.doc, "fleetTransport", { x: 200, y: 400 });
    const usesOf = (d: typeof doc) =>
      flowEdges(d, new Set()).filter((e) => e.target === carry.id && e.type === "uses");
    expect(usesOf(carry.doc)).toEqual([]);
    const chosen = updateBlock(carry.doc, carry.id, "fleetTransport", (b) => ({
      ...b,
      fleet: fleet.id,
    }));
    expect(usesOf(chosen).map((e) => [e.source, e.sourceHandle, e.targetHandle])).toEqual([
      [fleet.id, "res", "res"],
    ]);
  });
});

describe("flowchart keyboard travel", () => {
  const first = ids[0] as string;
  it("follows connections right and back left", () => {
    const next = nextBlock(doc, first, "ArrowRight");
    expect(doc.connections.some((c) => c.from === first && c.to === next)).toBe(true);
    expect(nextBlock(doc, next as string, "ArrowLeft")).toBe(first);
  });

  it("steps through blocks in model order with Up and Down, stopping at the ends", () => {
    expect(nextBlock(doc, first, "ArrowDown")).toBe(ids[1]);
    expect(nextBlock(doc, first, "ArrowUp")).toBeNull();
  });

  it("takes a resource pool to the block that seizes it", () => {
    const pool = ids.find((id) => doc.blocks[id]?.kind === "resourcePool") as string;
    const to = nextBlock(doc, pool, "ArrowRight") as string;
    const b = doc.blocks[to];
    expect(b?.kind === "processor" && b.resources.some((r) => r.pool === pool)).toBe(true);
  });
});
