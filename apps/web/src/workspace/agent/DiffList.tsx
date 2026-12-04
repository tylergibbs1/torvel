import { ChangeDiff, type ChangedObject } from "@torvel/ui";
import type { DiffRow } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { groupByObject } from "./activity-summary.ts";

/** Field rows shown before the list says "N more"; a long diff stays one glance tall. */
const MAX_ROWS = 20;

/** A diff's rows as the kit's objects, in first-seen order, cut to `limit` field rows. */
export function changedObjects(
  rows: readonly DiffRow[],
  limit = MAX_ROWS,
): { objects: ChangedObject[]; hidden: number } {
  let budget = limit;
  const objects: ChangedObject[] = [];
  let shownRows = 0;
  for (const o of groupByObject(rows)) {
    if (budget <= 0) break;
    const shown = o.rows.slice(0, budget);
    budget -= shown.length;
    shownRows += shown.length;
    const key = `${o.subject}:${o.objectId}`;
    objects.push(
      o.change === "changed"
        ? {
            key,
            name: o.object,
            change: "changed",
            fields: shown.flatMap((d) =>
              d.change === "changed" ? [{ field: d.field, before: d.before, after: d.after }] : [],
            ),
          }
        : {
            key,
            name: o.object,
            change: o.change,
            contents: shown.flatMap((d) => (d.change === "changed" ? [] : d.contents)),
          },
    );
  }
  return { objects, hidden: rows.length - shownRows };
}

/** A semantic diff per object, in the user's words (rows are formatted by human-text.ts). */
export function DiffList({ rows }: { rows: readonly DiffRow[] }) {
  const { objects, hidden } = changedObjects(rows);
  return (
    <ChangeDiff
      objects={objects}
      handle="agent:diff"
      labels={{
        to: t("diff.to"),
        added: t("activity.objectAdded"),
        removed: t("activity.objectRemoved"),
        ...(hidden > 0 ? { more: t("approval.more", { n: hidden }) } : {}),
      }}
    />
  );
}
