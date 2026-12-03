import { canonicalJson, type Model } from "@unbuilt/contracts";
import { sha256Hex } from "./sha256.ts";

/** SHA-256 of the canonical JSON of a parsed (defaults-applied) model. */
export function hashModel(model: Model): string {
  return sha256Hex(canonicalJson(model));
}
