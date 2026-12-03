import { Pressable } from "@unbuilt/ui";
import { CircleCheck, CircleX, TriangleAlert } from "lucide-react";
import { t } from "../../locales/t.ts";
import { useDoc } from "../../state/model-store.ts";
import { useProblems } from "../../state/problems-store.ts";
import { useUi } from "../../state/ui-store.ts";

export function ProblemsList() {
  const problems = useProblems((s) => s.problems);
  const doc = useDoc();
  if (problems.length === 0) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-13 text-muted-foreground">
        <CircleCheck className="size-4 text-busy" aria-hidden />
        {t("problems.none")}
      </div>
    );
  }
  const sorted = [...problems].sort((a, b) =>
    a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1,
  );
  return (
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
              className="grid h-auto min-h-7 grid-cols-[--spacing(4)_minmax(0,1fr)_auto] items-start py-1.5 whitespace-normal"
            >
              {p.severity === "error" ? (
                <CircleX className="mt-0.5 size-3.5 text-down" aria-label={t("problems.error")} />
              ) : (
                <TriangleAlert
                  className="mt-0.5 size-3.5 text-blocked"
                  aria-label={t("problems.warning")}
                />
              )}
              {/* The message wraps: it is the part users need, so it is never cut. */}
              <span className="min-w-0 text-pretty">{p.message}</span>
              <span
                className="max-w-48 truncate pt-px font-mono text-11 text-faint"
                title={`${obj ? obj.id : t("problems.model")}${p.field ? `.${p.field}` : ""}`}
              >
                {obj ? obj.id : t("problems.model")}
                {p.field ? `.${p.field}` : ""}
              </span>
            </Pressable>
          </li>
        );
      })}
    </ul>
  );
}
