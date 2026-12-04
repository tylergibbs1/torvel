import type { EnginePriority } from "./engine-model.ts";
import type { Entity } from "./entity.ts";

/**
 * An entity's rank under `rule`: larger ranks are served first, whatever the
 * rule's order, so callers compare one way only.
 */
export function rankOf(rule: EnginePriority, e: Entity): number {
  const index = rule.attributeIndexByType[e.type];
  const value = index === undefined ? undefined : e.attrs[index];
  if (typeof value !== "number") {
    throw new Error(`entity type ${e.type} has no number priority attribute (validation bug)`);
  }
  return rule.highestFirst ? value : -value;
}
