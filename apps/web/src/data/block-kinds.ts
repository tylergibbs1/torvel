/**
 * The one way the web app does something per block kind: a table with an entry for every kind,
 * read through `byKind`. The table type is mapped over the kind union, so adding a kind fails to
 * compile at every table that does not handle it yet, and each entry sees its own block type.
 * A `switch` over block kinds is lint-banned outside the engine and model (lint/no-block-kind-switch.grit).
 */

interface Kinded {
  readonly kind: string;
}

/** One handler per kind of `U` (a block, or a contract model object), each typed to its kind. */
export type KindTable<U extends Kinded, T, Extra extends readonly unknown[] = []> = {
  readonly [K in U["kind"]]: (item: Extract<U, { kind: K }>, ...extra: Extra) => T;
};

/** Runs the entry of `table` for `item`'s kind. */
export function byKind<U extends Kinded, T, Extra extends readonly unknown[]>(
  table: KindTable<U, T, Extra>,
  item: U,
  ...extra: Extra
): T {
  // The mapped type pairs each kind with its own handler; TypeScript cannot correlate the
  // indexed handler with `item`'s narrowed type, so the call goes through the shared shape.
  const handler = table[item.kind as U["kind"]] as (item: U, ...extra: Extra) => T;
  return handler(item, ...extra);
}
