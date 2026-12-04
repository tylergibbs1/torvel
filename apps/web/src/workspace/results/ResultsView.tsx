import { Alert, AlertDescription, AlertTitle, Button, Icon, Menu, useToast } from "@torvel/ui";
import { useEffect, useMemo } from "react";
import { source } from "../../data/source.ts";
import { experimentInFlight } from "../../data/status-sets.ts";
import type {
  ExperimentProgress,
  ExperimentResults,
  KpiDefinition,
  ProjectSummary,
} from "../../data/types.ts";
import { timings } from "../../lib/timings.ts";
import { t } from "../../locales/t.ts";
import { useDoc, useModel } from "../../state/model-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { ExperimentProgressCard } from "../experiments/ExperimentProgress.tsx";
import { useExperimentProgress } from "../experiments/progress-store.ts";
import { ResultsBodySkeleton } from "../skeletons.tsx";
import { DashboardsSection } from "./dashboards/DashboardsSection.tsx";
import { KpiCard } from "./KpiCard.tsx";
import { ResultsDetails } from "./ResultsDetails.tsx";
import { answerOf, methodNote } from "./reading.ts";
import { useExperimentResults } from "./results-store.ts";
import { StudyPanel } from "./StudyPanel.tsx";

export function ResultsView() {
  const results = useExperimentResults();
  const progress = useExperimentProgress();
  if (results === null) return <ResultsPending progress={progress} />;
  return <ResultsBody results={results} />;
}

/** A scenario as the toolbar names it, for a job that has no results (and so no arm labels) yet. */
const scenarioNamer = (project: ProjectSummary) => (id: string) =>
  project.scenarios.find((s) => s.id === id)?.name ?? id;

/**
 * Results before any exist. While an experiment is under way the page shows each scenario's
 * progress over the shape the results will take; otherwise it says why there are none and where
 * to start one.
 */
export function ResultsPending({ progress }: { progress: ExperimentProgress }) {
  const setTab = useUi((s) => s.setTab);
  const project = useModel((s) => s.project);
  const inFlight = experimentInFlight(progress);
  return (
    <div
      className="mx-auto flex max-w-6xl flex-col gap-6 px-8 py-6"
      data-handle="results:pending"
      data-status={progress.status}
    >
      <header className="flex flex-col items-start gap-3">
        <h2 className="text-20 font-semibold">
          {inFlight ? t("results.runningTitle") : t("results.pendingTitle")}
        </h2>
        <p
          className={
            progress.status === "failed" ? "text-13 text-danger" : "text-13 text-muted-foreground"
          }
          role="status"
        >
          {inFlight ? t("results.runningHint") : resultsPendingCopy(progress)}
        </p>
        {!inFlight && (
          <Button variant="secondary" size="md" onClick={() => setTab("experiments")}>
            {t("results.openExperiments")}
          </Button>
        )}
      </header>
      {inFlight && (
        <>
          <ExperimentProgressCard
            progress={progress}
            idle={{ scenarios: [], replications: 0 }}
            nameOf={scenarioNamer(project)}
          />
          <ResultsBodySkeleton arms={progress.arms.length} />
        </>
      )}
      <DashboardsSection />
    </div>
  );
}

/** What Results says with no results yet, for each state of the experiment. */
export function resultsPendingCopy(p: ExperimentProgress): string {
  switch (p.status) {
    case "idle":
    case "completed":
      return t("results.empty");
    case "starting":
      return t("results.pendingStarting");
    case "running":
      return t("results.pendingRunning", { done: p.completed, count: p.total });
    case "summarizing":
      return t("results.pendingSummarizing");
    case "cancelled":
      return t("results.pendingCancelled");
    case "failed":
      return p.message === ""
        ? t("results.pendingFailed")
        : t("results.pendingFailedMessage", { message: p.message });
  }
}

/** Says the statistics cover fewer replications than planned (a cancelled experiment). */
function PartialNotice({ results }: { results: ExperimentResults }) {
  if (results.partial === null) return null;
  return (
    <Alert role="status" data-handle="results:partial">
      <Icon name="none" />
      <AlertTitle>{t("results.partial", results.partial)}</AlertTitle>
      <AlertDescription>{t("results.partialHint")}</AlertDescription>
    </Alert>
  );
}

/** Where a newer experiment stands, over results from an earlier one. */
function NewerRunNotice() {
  const p = useExperimentProgress();
  if (!experimentInFlight(p)) return null;
  return (
    <Alert role="status" data-handle="results:newer-running">
      <Icon name="history" />
      <AlertTitle>{resultsPendingCopy(p)}</AlertTitle>
      <AlertDescription>{t("results.newerRunningHint")}</AlertDescription>
    </Alert>
  );
}

/** Says when the results describe a different model than the one being edited. */
function StaleNotice({ results }: { results: ExperimentResults }) {
  const doc = useDoc();
  const current = useMemo(() => source.modelHash(doc), [doc]);
  const ran = results.provenance.modelHash;
  if (ran === null || current === ran) return null;
  return (
    <Alert role="status" data-handle="results:stale">
      <Icon name="history" />
      <AlertTitle>{t("results.staleUnknown")}</AlertTitle>
      <AlertDescription>{t("results.staleHint")}</AlertDescription>
    </Alert>
  );
}

/**
 * The answer first, in words; then the objective's comparison, the other KPIs at table size and
 * how it was judged, said once. Charts that explain the answer stay under Details.
 */
function ResultsBody({ results }: { results: ExperimentResults }) {
  const theme = useUi((s) => s.theme);
  const answer = useMemo(() => answerOf(results), [results]);
  // The verdict heading is on screen once this commit paints (lib/timings.ts).
  useEffect(() => timings.endAfterPaint("experimentVerdict"));
  const lead: KpiDefinition | undefined =
    results.kpis.find((k) => k.objective !== null) ?? results.kpis[0];
  const others = results.kpis.filter((k) => k !== lead);
  if (!lead) return null;
  return (
    <div
      className="mx-auto flex max-w-6xl flex-col gap-6 px-8 py-6"
      data-theme-key={theme}
      data-handle={`results:answer:${answer.kind}`}
    >
      <header className="flex items-start justify-between gap-6">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h2 className="text-20 font-semibold text-balance" data-handle="results:answer">
            {answer.title}
          </h2>
          {answer.support && (
            <p className="text-13 text-pretty text-muted-foreground tnum">{answer.support}</p>
          )}
          {answer.hint && <p className="text-12 text-pretty text-faint">{answer.hint}</p>}
        </div>
        <ExportMenu results={results} />
      </header>

      <PartialNotice results={results} />
      <NewerRunNotice />
      <StaleNotice results={results} />
      {results.study && <StudyPanel study={results.study} />}

      <KpiCard results={results} kpi={lead} lead />

      {others.length > 0 && (
        <section aria-labelledby="results-other" className="flex flex-col gap-2">
          <h3 id="results-other" className="text-13 font-medium">
            {t("results.otherKpis")}
          </h3>
          <div className="flex flex-col gap-3">
            {others.map((k) => (
              <KpiCard key={k.key} results={results} kpi={k} />
            ))}
          </div>
        </section>
      )}

      <p className="max-w-3xl text-12 text-pretty text-faint" data-handle="results:method">
        {methodNote(results)}
      </p>

      <ResultsDetails results={results} focus={answer.scenario} />
      <DashboardsSection />
    </div>
  );
}

/** One menu for the three exports, so they don't compete with the answer for the header. */
function ExportMenu({ results }: { results: ExperimentResults }) {
  const toast = useToast();
  const reports = source.reports;
  return (
    <Menu
      align="end"
      trigger={
        <Button size="md" variant="secondary" data-handle="results:export">
          <Icon name="download" />
          {t("results.export")}
          <Icon name="chevron-down" />
        </Button>
      }
      entries={[
        {
          label: t("results.exportCsv"),
          onSelect: () => download("results.csv", toCsv(results), "text/csv"),
        },
        {
          label: t("results.exportJson"),
          onSelect: () =>
            download("results.json", JSON.stringify(results, null, 2), "application/json"),
        },
        { kind: "separator" },
        {
          label: t("results.exportReport"),
          icon: <Icon name="report" />,
          // Reports are rendered by the server; offline the row stays, saying why it can't run.
          ...(reports === null ? { disabled: { reason: t("results.reportOffline") } } : {}),
          onSelect: () => {
            if (reports === null) return;
            // Opened now, inside the click, so the browser doesn't block it as a pop-up.
            const tab = window.open("", "_blank");
            reports.printable(results).then(
              (html) => {
                // A blocked pop-up still gets the report, as a file to open and print.
                if (tab === null) return download("report.html", html, "text/html");
                tab.opener = null;
                tab.location.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
              },
              (err: unknown) => {
                tab?.close();
                toast({
                  title: t("results.reportFailed"),
                  description: err instanceof Error ? err.message : String(err),
                });
              },
            );
          },
        },
      ]}
    />
  );
}

/* ---------------- helpers ---------------- */

function toCsv(results: ExperimentResults): string {
  const slug: Record<KpiDefinition["unit"], string> = {
    "/h": "per_h",
    min: "min",
    entities: "entities",
    "%": "pct",
  };
  const header = results.kpis.map((k) => `${k.key}_${slug[k.unit]}`).join(",");
  const rows = [`scenario,replication,seed,${header}`];
  for (const s of results.scenarios) {
    for (let r = 0; r < results.replications; r++) {
      rows.push(
        [
          JSON.stringify(s.name),
          r + 1,
          results.seeds[r] ?? "",
          ...results.kpis.map((k) => s.values[k.key][r]?.toFixed(4) ?? ""),
        ].join(","),
      );
    }
  }
  return `${rows.join("\n")}\n`;
}

function download(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
