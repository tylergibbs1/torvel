import { canonicalJson, type Model } from "@torvel/contracts";
import { sha256Hex } from "./sha256.ts";

/** SHA-256 of the canonical JSON of a parsed (defaults-applied) model. */
export function hashModel(model: Model): string {
  return sha256Hex(canonicalJson(model));
}

/**
 * Identifies the base model a project's results were made from (no scenario patches, no path
 * lengths): what project.info reports and experiments record. A run manifest's `modelHash` is a
 * different thing, the effective model of one scenario; never compare the two.
 */
export function baseModelHash(project: { readonly model: Model }): string {
  return hashModel(project.model);
}
