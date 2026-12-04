import type { Estimate, StudyAnalysis, StudyRecord } from "@torvel/contracts";
import { cx, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@torvel/ui";
import type { ReactNode } from "react";
import { fmt } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";

/** Three significant figures, so indices, utilisations and hours all read sensibly. */
function num(x: number): string {
  const magnitude = x === 0 ? 0 : Math.floor(Math.log10(Math.abs(x)));
  return fmt(x, Math.max(0, Math.min(4, 2 - magnitude)));
}
const range = (lo: number, hi: number) => `${num(lo)} to ${num(hi)}`;
const estimate = (e: Estimate) =>
  e.kind === "interval"
    ? `${num(e.mean)} ± ${num(e.ci.halfWidth)}`
    : e.kind === "insufficient"
      ? num(e.mean)
      : "—";
/** Column heads as KpiCard sets them. */
const HEAD = "h-8 text-12 font-normal text-muted-foreground";
const yesNo = (b: boolean) => (b ? t("study.yes") : t("study.no"));

function Grid({
  head,
  rows,
}: {
  head: readonly string[];
  rows: readonly (readonly ReactNode[])[];
}) {
  return (
    <Table className="w-full">
      <TableHeader>
        <TableRow className="h-8 hover:bg-transparent">
          {head.map((h, i) => (
            <TableHead key={h} className={cx(HEAD, i === 0 ? "px-4" : "px-4 text-right")}>
              {h}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows are a fixed, ordered projection
          <TableRow key={i} className="h-8">
            {r.map((c, j) => (
              <TableCell
                key={head[j]}
                className={j === 0 ? "px-4 text-13" : "px-4 text-right text-13 tnum"}
              >
                {c}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** The per-method table; a sweep has none (its points are the arms shown below). */
function AnalysisTable({ analysis }: { analysis: StudyAnalysis }) {
  switch (analysis.kind) {
    case "sweep":
      return null;
    case "monteCarlo":
      return (
        <Grid
          head={[
            t("study.col.metric"),
            t("study.col.mean"),
            t("study.col.p5p95"),
            t("study.col.parameterShare"),
          ]}
          rows={analysis.outputs.map((o) => {
            const q = (p: number) => o.quantiles.find((x) => x.p === p)?.value;
            const lo = q(0.05);
            const hi = q(0.95);
            const share = o.variance.parameterShare;
            return [
              o.metric,
              estimate(o.mean),
              lo === undefined || hi === undefined ? "—" : range(lo, hi),
              share === null ? t("study.notEstimated") : `${fmt(share * 100, 0)}%`,
            ];
          })}
        />
      );
    case "morris":
      return (
        <Grid
          head={[
            t("study.col.metric"),
            t("study.col.factor"),
            t("study.col.muStar"),
            t("study.col.rank"),
          ]}
          rows={analysis.effects.flatMap((e) =>
            e.factors.map((f) => [
              e.metric,
              f.factor,
              `${num(f.muStar)} (${range(f.muStarCi.lower, f.muStarCi.upper)})`,
              String(f.rank),
            ]),
          )}
        />
      );
    case "sobol":
      return (
        <Grid
          head={[
            t("study.col.metric"),
            t("study.col.factor"),
            t("study.col.first"),
            t("study.col.total"),
          ]}
          rows={analysis.indices.flatMap((m) =>
            m.factors.map((f) => [
              m.metric,
              f.factor,
              `${num(f.first)} (${range(f.firstCi.lower, f.firstCi.upper)})`,
              `${num(f.total)} (${range(f.totalCi.lower, f.totalCi.upper)})`,
            ]),
          )}
        />
      );
    case "optimize": {
      const s = analysis.selection;
      const outcome =
        s.outcome === "selected" && s.selected !== null
          ? t("study.selected", { arm: s.selected })
          : s.outcome === "no-feasible"
            ? t("study.noFeasible")
            : t("study.inContention");
      return (
        <Grid
          head={[t("study.col.arm"), t("study.col.replications"), t("study.col.outcome")]}
          rows={s.finalists.map((arm) => [
            arm,
            String(s.replications[arm] ?? 0),
            arm === s.selected || (s.selected === null && s.survivors.includes(arm)) ? outcome : "",
          ])}
        />
      );
    }
    case "calibrate":
      return (
        <Grid
          head={[t("study.col.factor"), t("study.col.posterior"), t("study.col.identified")]}
          rows={analysis.posterior.map((p) => [
            p.factor,
            `${num(p.mean)} (${range(p.q025, p.q975)})`,
            yesNo(p.identified),
          ])}
        />
      );
    case "precision":
      return (
        <Grid
          head={[
            t("study.col.arm"),
            t("study.col.metric"),
            t("study.col.halfWidth"),
            t("study.col.required"),
            t("study.col.met"),
          ]}
          rows={analysis.checks.map((c) => [
            c.arm,
            c.metric,
            c.halfWidth === null ? "—" : num(c.halfWidth),
            c.required === null ? "—" : num(c.required),
            yesNo(c.met),
          ])}
        />
      );
  }
}

/** What a study (experiment.study) found: its statement, its method's table and its sources. */
export function StudyPanel({ study }: { study: StudyRecord }) {
  const kind = study.analysis.kind;
  return (
    <section
      aria-labelledby="study-title"
      className="flex flex-col overflow-hidden surface-card"
      data-handle={`results:study:${kind}`}
    >
      <header className="flex items-baseline justify-between gap-3 px-4 pt-3 pb-1">
        <h3 id="study-title" className="text-15 font-medium">
          {t(`study.title.${kind}`)}
        </h3>
        <span className="shrink-0 text-12 text-faint tnum">
          {t("study.budget", { points: study.budget.points, runs: study.budget.runs })}
        </span>
      </header>
      <p className="max-w-3xl px-4 pb-3 text-13 text-pretty text-muted-foreground">
        {study.statement}
      </p>
      <AnalysisTable analysis={study.analysis} />
      <details className="px-4 py-3 text-12 text-faint">
        <summary>{t("study.references")}</summary>
        <ul className="mt-1 flex flex-col gap-1 pl-4">
          {study.references.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}
