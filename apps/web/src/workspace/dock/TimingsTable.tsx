import { cx, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@torvel/ui";
import { useSyncExternalStore } from "react";
import { TIMINGS } from "../../lib/timing-budgets.ts";
import { timings, timingTable } from "../../lib/timings.ts";
import { t } from "../../locales/t.ts";

/** The latest value of each user-facing timing against its budget (lib/timings.ts). */
export function TimingsTable() {
  const recent = useSyncExternalStore(timings.subscribe, timings.recent);
  const rows = timingTable(recent);
  if (rows.length === 0)
    return (
      <p className="px-3 py-6 text-center font-sans text-13 text-muted-foreground">
        {t("timings.empty")}
      </p>
    );
  return (
    <Table className="text-12" data-handle="console:timings">
      <TableHeader>
        <TableRow>
          <TableHead>{t("timings.what")}</TableHead>
          <TableHead className="text-right">{t("timings.latest")}</TableHead>
          <TableHead className="text-right">{t("timings.budget")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.name} data-handle={`console:timing:${r.name}`} data-over={r.over}>
            <TableCell className="font-sans">{t(`timings.${r.name}`)}</TableCell>
            <TableCell className={cx("text-right tnum", r.over && "text-warning")}>
              {t("timings.ms", { count: r.ms })}
              {r.over && <span className="sr-only">{t("timings.overBudget")}</span>}
            </TableCell>
            <TableCell className="text-right text-muted-foreground tnum">
              {t("timings.ms", { count: TIMINGS[r.name].budgetMs })}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
