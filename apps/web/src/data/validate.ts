import { isArrival } from "@torvel/contracts";
import { t } from "../locales/t.ts";
import type { Block, ModelDocument, Problem } from "./types.ts";
import { BLOCK_LABEL } from "./types.ts";

const hasInput = (b: Block) => !isArrival(b) && b.kind !== "resourcePool";
const hasOutput = (k: Block["kind"]) => k !== "sink" && k !== "resourcePool";

/** Local stand-in for the server's model.validate. Errors block runs; warnings don't. */
export function validateDocument(doc: ModelDocument): Problem[] {
  const problems: Problem[] = [];
  const blocks = doc.order.map((id) => doc.blocks[id]).filter((b): b is Block => b !== undefined);
  if (!blocks.some(isArrival)) {
    problems.push({
      id: "no-source",
      severity: "error",
      object: null,
      message: t("problem.noSource"),
    });
  }
  for (const b of blocks) {
    const outs = doc.connections.filter((c) => c.from === b.id);
    const ins = doc.connections.filter((c) => c.to === b.id);
    if (hasInput(b) && ins.length === 0) {
      problems.push({
        id: `${b.id}:in`,
        severity: "error",
        object: b.id,
        message: t("problem.inputOpen", { name: b.name }),
      });
    }
    if (b.kind === "router") {
      for (const port of ["outT", "outF"] as const) {
        if (!outs.some((c) => c.fromPort === port)) {
          problems.push({
            id: `${b.id}:${port}`,
            severity: "error",
            object: b.id,
            message:
              port === "outT"
                ? t("problem.trueOpen", { name: b.name })
                : t("problem.falseOpen", { name: b.name }),
          });
        }
      }
    } else if (hasOutput(b.kind) && !outs.some((c) => c.fromPort !== "outTimeout")) {
      problems.push({
        id: `${b.id}:out`,
        severity: "error",
        object: b.id,
        message: t("problem.outputOpen", { name: b.name }),
      });
    }
    if (b.kind === "queue" && b.timeout?.action === "divert") {
      if (!outs.some((c) => c.fromPort === "outTimeout")) {
        problems.push({
          id: `${b.id}:outTimeout`,
          severity: "error",
          object: b.id,
          message: t("problem.timeoutOpen", { name: b.name }),
        });
      }
    }
    if (b.kind === "processor") {
      for (const need of b.resources) {
        const pool = doc.blocks[need.pool];
        if (pool?.kind !== "resourcePool") {
          problems.push({
            id: `${b.id}:pool`,
            severity: "error",
            object: b.id,
            field: "resources",
            message: t("problem.poolMissing", { name: b.name }),
          });
        } else if (need.quantity > pool.capacity) {
          problems.push({
            id: `${b.id}:qty`,
            severity: "error",
            object: b.id,
            field: "resources",
            message: t("problem.poolTooSmall", {
              name: b.name,
              qty: need.quantity,
              pool: pool.name,
              capacity: pool.capacity,
            }),
          });
        }
      }
    }
    for (const [field, assumption] of Object.entries(b.assumptions)) {
      const status = assumption?.status;
      if (status === "unknown") {
        problems.push({
          id: `${b.id}:${field}:unknown`,
          severity: "warning",
          object: b.id,
          field,
          message: t("problem.unknown", { name: b.name, field }),
        });
      } else if (status === "estimated") {
        problems.push({
          id: `${b.id}:${field}:est`,
          severity: "warning",
          object: b.id,
          field,
          message: t("problem.estimated", { name: b.name, field }),
        });
      }
    }
    if (b.kind === "processor" && b.downtime === null) {
      problems.push({
        id: `${b.id}:nodown`,
        severity: "warning",
        object: b.id,
        field: "downtime",
        message: t("problem.noDowntime", { name: b.name, kind: BLOCK_LABEL[b.kind] }),
      });
    }
  }
  return problems;
}
