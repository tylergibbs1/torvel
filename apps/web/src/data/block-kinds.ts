/**
 * The one way the web app does something per block kind: a `KindTable` with an entry for every
 * kind, read through `byKind` (both from @torvel/contracts, shared with the model and engine).
 * A `switch` over block kinds is lint-banned outside the engine and model (lint/no-block-kind-switch.grit).
 */
export { byKind, type KindTable } from "@torvel/contracts";
