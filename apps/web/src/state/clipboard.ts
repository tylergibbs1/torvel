import { create } from "zustand";
import type { ModelDocument, ObjectId } from "../data/types.ts";

/** Blocks to paste: the document as it was when they were copied, and which of its blocks. */
export interface BlockClipboard {
  readonly source: ModelDocument;
  readonly ids: readonly [ObjectId, ...ObjectId[]];
}

/** The blocks of `ids` in `source`, or null when none of them is a block (nothing to copy). */
export function blockClipboard(
  source: ModelDocument,
  ids: readonly string[],
): BlockClipboard | null {
  const [first, ...rest] = ids.filter((id) => source.blocks[id]) as ObjectId[];
  return first === undefined ? null : { source, ids: [first, ...rest] };
}

/** The workspace's block clipboard. Text fields keep the system clipboard. */
export const useClipboard = create<{
  copied: BlockClipboard | null;
  copy(clip: BlockClipboard): void;
}>()((set) => ({
  copied: null,
  copy: (copied) => set({ copied }),
}));
