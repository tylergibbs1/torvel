import type { ModelDocument } from "../../data/types.ts";

export type FlowArrow = "ArrowRight" | "ArrowLeft" | "ArrowUp" | "ArrowDown";

export const isFlowArrow = (key: string): key is FlowArrow =>
  key === "ArrowRight" || key === "ArrowLeft" || key === "ArrowUp" || key === "ArrowDown";

const PRIMARY = new Set(["out", "outT"]);

/**
 * Keyboard travel between blocks along the flowchart: Right follows the block's output (its
 * main port first), Left goes back to what feeds it, Up and Down step through the blocks in
 * model order. A resource pool's Right and Left go to the first block that seizes it.
 */
export function nextBlock(doc: ModelDocument, from: string, key: FlowArrow): string | null {
  const order: readonly string[] = doc.order.filter((id) => doc.blocks[id] && doc.diagram[id]);
  const at = order.indexOf(from);
  if (at < 0) return order[0] ?? null;
  if (key === "ArrowDown") return order[at + 1] ?? null;
  if (key === "ArrowUp") return order[at - 1] ?? null;
  const block = doc.blocks[from];
  if (block?.kind === "resourcePool")
    return (
      order.find((id) => {
        const b = doc.blocks[id];
        return b?.kind === "processor" && b.resources.some((r) => r.pool === from);
      }) ?? null
    );
  if (key === "ArrowRight") {
    const out = doc.connections.filter((c) => c.from === from);
    const main = out.find((c) => PRIMARY.has(c.fromPort)) ?? out[0];
    return main?.to ?? null;
  }
  return doc.connections.find((c) => c.to === from)?.from ?? null;
}
