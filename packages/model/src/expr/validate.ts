import type { Model, ValidationIssue } from "@torvel/contracts";
import { error } from "../issues.ts";
import { checkExpression, modelScope } from "./check.ts";
import { expressionFields } from "./fields.ts";

// Model checks for expressions and the tables they read.

/** Every expression field parsed and typed; an issue names the object, field and offset. */
export function expressionIssues(model: Model): ValidationIssue[] {
  const withEntity = modelScope(model, true);
  const withoutEntity = modelScope(model, false);
  const issues: ValidationIssue[] = [];
  model.objects.forEach((o, index) => {
    for (const f of expressionFields(o, model)) {
      if (f.expected.length === 0) continue; // an unknown attribute is reported by attributeIssues
      const r = checkExpression(f.text, f.entity ? withEntity : withoutEntity, f.expected);
      if (r.ok) continue;
      const field = f.path.filter((p) => typeof p === "string").join(".");
      issues.push(
        error(
          "invalid_expression",
          `${o.kind} "${o.id}" ${field}: ${r.message} (at character ${r.offset + 1} of "${f.text}")`,
          { objectId: o.id, path: ["model", "objects", index, ...f.path] },
        ),
      );
    }
  });
  return issues;
}

/** Table ids are unique, and object cells name objects of the model. */
export function tableIssues(model: Model): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const objects = new Set<string>(model.objects.map((o) => o.id));
  const seen = new Set<string>();
  (model.tables ?? []).forEach((t, ti) => {
    if (seen.has(t.id))
      issues.push(
        error("duplicate_id", `Duplicate table id "${t.id}"`, { path: ["model", "tables", ti] }),
      );
    seen.add(t.id);
    t.columns.forEach((c, ci) => {
      if (c.type !== "object") return;
      const missing = t.rows.flatMap((row, ri) => {
        const cell = row[ci];
        return typeof cell === "string" && !objects.has(cell) ? [{ ri, cell }] : [];
      });
      for (const { ri, cell } of missing.slice(0, 20))
        issues.push(
          error(
            "unknown_reference",
            `Table "${t.id}" row ${ri + 1}, column ${c.name} names "${cell}", which is not an object of the model`,
            { path: ["model", "tables", ti, "rows", ri, ci] },
          ),
        );
    });
  });
  return issues;
}
