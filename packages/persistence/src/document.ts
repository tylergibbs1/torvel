import { canonicalJson } from "@unbuilt/contracts";

/** Canonical on-disk form: sorted keys, 2-space indent, trailing newline. */
export function serializeDocument(value: unknown): string {
  return `${canonicalJson(value, 2)}\n`;
}
