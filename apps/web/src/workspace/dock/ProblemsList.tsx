import { Button, Pressable, RunStatusGlyph } from "@torvel/ui";
import { CircleCheck, CircleX, TriangleAlert } from "lucide-react";
import { t } from "../../locales/t.ts";
import { useDoc } from "../../state/model-store.ts";
import { useProblems } from "../../state/problems-store.ts";
import { type RunPhase, useRunPhase } from "../../state/run-phase.ts";
import { useUi } from "../../state/ui-store.ts";
import { failureSummary, showConsole } from "./RunStatus.tsx";

/**
 * What an empty Problems list says, for where the run is. "Ready to run" is only true with no
 * run; once one exists the model is still checked, so the line says only that.
 */
export function problemsEmptyCopy(phase: RunPhase): string {
  switch (phase.kind) {
    case "idle":
      return t("problems.none");
    case "starting":
    case "running":
    case "paused":
    case "finished":
    case "stopped":
    case "failed":
      return t("problems.noneInRun");
  }
}

/** A failed run heads Problems: it is the problem the user has right now. */
function RunFailureRow({ phase }: { phase: Extract<RunPhase, { kind: "failed" }> }) {
  return (
    <div
      className="grid min-h-7 grid-cols-[--spacing(4)_minmax(0,1fr)_auto] items-start gap-2 px-3 py-1 hairline-b"
      data-handle="problems:run-failed"
    >
      <span className="mt-1">
        <RunStatusGlyph status="failed" label={t("run.phase.failed")} />
      </span>
      <span className="min-w-0 text-13 text-pretty">
        <span className="text-danger">{t("run.phase.failed")}</span>
        <span className="text-muted-foreground"> · {failureSummary(phase.failure.reason)}</span>
      </span>
      <Button
        size="sm"
        variant="ghost"
        onClick={showConsole}
        data-handle="problems:run-failed:console"
      >
        {t("run.showInConsole")}
      </Button>
    </div>
  );
}

export function ProblemsList() {
  const problems = useProblems((s) => s.problems);
  const phase = useRunPhase();
  const doc = useDoc();
  const failure = phase.kind === "failed" ? <RunFailureRow phase={phase} /> : null;
  if (problems.length === 0) {
    return (
      <div className="flex h-full flex-col">
        {failure}
        <div
          className="flex flex-1 items-center justify-center gap-2 text-13 text-muted-foreground"
          data-handle="problems:empty"
          data-phase={phase.kind}
        >
          <CircleCheck className="size-4 text-faint" aria-hidden />
          {problemsEmptyCopy(phase)}
        </div>
      </div>
    );
  }
  const sorted = [...problems].sort((a, b) =>
    a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1,
  );
  return (
    <>
      {failure}
      <ul className="py-1" aria-label={t("problems.label")}>
        {sorted.map((p) => {
          const obj = p.object ? doc.blocks[p.object] : undefined;
          return (
            <li key={p.id}>
              <Pressable
                variant="row"
                data-handle={`problems:item:${p.id}`}
                onClick={() => {
                  if (!p.object) return;
                  const ui = useUi.getState();
                  ui.select([p.object]);
                  if (ui.tab !== "process" && ui.tab !== "layout" && ui.tab !== "3d")
                    ui.setTab("process");
                }}
                className="grid h-auto min-h-7 grid-cols-[--spacing(4)_minmax(0,1fr)_auto] items-start py-1 whitespace-normal"
              >
                {p.severity === "error" ? (
                  <CircleX
                    className="mt-0.5 size-3.5 text-danger"
                    aria-label={t("problems.error")}
                  />
                ) : (
                  <TriangleAlert
                    className="mt-0.5 size-3.5 text-warning"
                    aria-label={t("problems.warning")}
                  />
                )}
                {/* The message wraps: it is the part users need, so it is never cut. */}
                <span className="min-w-0 text-pretty">{p.message}</span>
                {/* Where it is, by the name the user gave it; the id is for the tooltip only. */}
                <span
                  className="max-w-48 truncate text-12 leading-5 text-faint"
                  title={`${obj ? obj.id : t("problems.model")}${p.field ? `.${p.field}` : ""}`}
                >
                  {obj ? obj.name : t("problems.model")}
                </span>
              </Pressable>
            </li>
          );
        })}
      </ul>
    </>
  );
}
