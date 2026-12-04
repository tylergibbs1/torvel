import type { BlockKind } from "../data/types.ts";
import { type PlainMessageId, t } from "../locales/t.ts";

/**
 * The one block list: the Palette shows it in these groups, and the insert popover and ⌘K's
 * "Add block" group list it in this order. A kind missing here fails typecheck below.
 */
export const BLOCK_PALETTE = [
  {
    group: "palette.process",
    kinds: [
      "source",
      "sink",
      "queue",
      "delay",
      "processor",
      "router",
      "gate",
      "batch",
      "split",
      "match",
      "assemble",
      "unbatch",
      "assign",
      "measureStart",
      "measureEnd",
    ],
  },
  { group: "palette.resources", kinds: ["resourcePool", "seize", "release"] },
  { group: "palette.space", kinds: ["transportLink", "storage"] },
] as const satisfies readonly { group: PlainMessageId; kinds: readonly BlockKind[] }[];

type Listed = (typeof BLOCK_PALETTE)[number]["kinds"][number];
/** Fails typecheck, naming the kinds, when a block kind is missing from the Palette. */
export const PALETTE_LISTS_EVERY_KIND: [Exclude<BlockKind, Listed>] extends [never]
  ? true
  : { "block kinds missing from BLOCK_PALETTE": Exclude<BlockKind, Listed> } = true;

export const PALETTE_KINDS: readonly BlockKind[] = BLOCK_PALETTE.flatMap((g) => g.kinds);
export const paletteGroupLabel = (g: (typeof BLOCK_PALETTE)[number]) => t(g.group);
