import { type BlockState, STATE_LABEL } from "@torvel/ui";
import { useMemo } from "react";
import { BLOCK_LABEL, type Block, type Connection, type ModelDocument } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useRun } from "../../state/run-store.ts";

/**
 * Accessible names for canvas objects, shared by the flowchart, the plan and the 3D view so a
 * screen reader or an OS-accessibility agent finds the same object by the same name everywhere.
 * Names use model names, never ids.
 */
/**
 * A block's accessible name: name, kind and, while a run is live, its state ("Cutting, Service,
 * Busy"). Screen readers and OS-accessibility agents (agent-desktop) address blocks by it.
 */
export function blockName(block: Block, state: BlockState | undefined): string {
  const kind = BLOCK_LABEL[block.kind];
  return state
    ? t("a11y.blockState", { name: block.name, kind, state: STATE_LABEL[state] })
    : t("a11y.block", { name: block.name, kind });
}

/** A connector's accessible name, by block names: "Cutting to Assembly buffer, True 90%". */
export function connectionName(doc: ModelDocument, c: Connection): string {
  const from = doc.blocks[c.from];
  const to = doc.blocks[c.to];
  const names = { from: from?.name ?? "", to: to?.name ?? "" };
  if (c.fromPort === "outTimeout") return t("a11y.edgeTimedOut", names);
  if (from?.kind !== "router") return t("a11y.edge", names);
  const yes = c.fromPort === "outT";
  if (from.condition !== null)
    return t("a11y.edgeCondition", { ...names, branch: yes ? t("a11y.true") : t("a11y.false") });
  return t("a11y.edgeBranch", {
    ...names,
    branch: yes ? t("a11y.true") : t("a11y.false"),
    n: Math.round((yes ? from.probabilityTrue : 1 - from.probabilityTrue) * 100),
  });
}

/**
 * Each block's live state while a run is live. Rebuilds only when a state changes (the store
 * slice is compared as one string), not on every run frame.
 */
export function useLiveStates(): ReadonlyMap<string, BlockState> {
  const key = useRun((s) =>
    s.slow
      ? Object.entries(s.slow.blocks)
          .map(([id, b]) => `${id}=${b.state}`)
          .join("|")
      : "",
  );
  return useMemo(
    () => new Map(key ? key.split("|").map((p) => p.split("=") as [string, BlockState]) : []),
    [key],
  );
}
