import { OBJECT_FAMILY_KINDS, type ObjectFamilyName, type ObjectKind } from "@torvel/contracts";
import type { BlockKind } from "../data/types.ts";
import { type PlainMessageId, t } from "../locales/t.ts";

/**
 * The one block list: one Palette group per object family (packages/contracts/src/objects),
 * in the family's order; the insert popover and ⌘K's "Add block" group list it in this order.
 * A new family needs only its `palette.<family>` group label.
 */
export const BLOCK_PALETTE = OBJECT_FAMILY_KINDS.map(({ family, kinds }) => ({
  group: `palette.${family}` satisfies PlainMessageId,
  kinds: kinds satisfies readonly BlockKind[],
}));

type Unpaired = Exclude<BlockKind, ObjectKind> | Exclude<ObjectKind, BlockKind>;
type Holds<T extends true> = T;
/** Fails typecheck, naming the kinds, when block kinds and object kinds differ. */
export type BlockKindsAreObjectKinds = Holds<
  [Unpaired] extends [never] ? true : { "block kinds and object kinds differ": Unpaired }
>;

export const PALETTE_KINDS: readonly BlockKind[] = BLOCK_PALETTE.flatMap((g) => g.kinds);
export const paletteGroupLabel = (g: { readonly group: `palette.${ObjectFamilyName}` }) =>
  t(g.group);
