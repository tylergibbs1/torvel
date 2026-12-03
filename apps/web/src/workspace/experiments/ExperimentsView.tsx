import {
  Button,
  cx,
  Field,
  NumberInput,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@unbuilt/ui";
import { CircleStop, Play } from "lucide-react";
import { use, useState, useSyncExternalStore } from "react";
import { source } from "../../data/source.ts";
import {
  type Direction,
  type ExperimentDefinition,
  type ExperimentProgress,
  OBJECTIVE_KEYS,
  type ObjectiveKey,
  type Scenario,
  type SeedPolicy,
} from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useDoc, useModel } from "../../state/model-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { DurationField } from "../properties/fields.tsx";
import { parameterRows } from "./parameter-rows.ts";

const definitionPromise = source.getExperiment();

/**
 * The parameter column stays in view while the scenario columns scroll sideways inside the card;
 * its own background and edge keep scrolled values from showing through.
 */
const STICKY_COLUMN = "sticky left-0 z-10 bg-surface-1 hairline-r";

/** The way each objective is usually optimized: more output, less waiting and stock. */
const NATURAL_DIRECTION: Readonly<Record<ObjectiveKey, Direction>> = {
  throughput: "maximize",
  cycleTime: "minimize",
  wip: "minimize",
};

let progress: ExperimentProgress = { status: "idle", replications: [] };
const progressListeners = new Set<() => void>();
source.subscribeExperiment((p) => {
  progress = p;
  for (const l of progressListeners) l();
});
export function useExperimentProgress(): ExperimentProgress {
  return useSyncExternalStore(
    (l) => {
      progressListeners.add(l);
      return () => progressListeners.delete(l);
    },
    () => progress,
  );
}

export function ExperimentsView() {
  const initial = use(definitionPromise);
  const [def, setDef] = useState<ExperimentDefinition>(initial);
  const project = useModel((s) => s.project);
  const doc = useDoc();
  const p = useExperimentProgress();
  const scenarios = [def.baseline, ...def.candidates]
    .map((id) => project.scenarios.find((s) => s.id === id))
    .filter((s): s is Scenario => s !== undefined);
  const running = p.status === "running";

  const rows = parameterRows(scenarios, (o, p) => source.parameterValue(doc, o, p));

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-8 py-6">
      <header className="flex items-start justify-between gap-6">
        <div className="flex flex-col gap-1">
          <h2 className="text-20 font-semibold">{t("experiments.title")}</h2>
          <p className="max-w-2xl text-13 text-muted-foreground">{t("experiments.description")}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {running ? (
            <Button
              variant="secondary"
              size="lg"
              onClick={() => source.cancelExperiment()}
              data-handle="experiments:cancel"
            >
              <CircleStop />
              {t("experiments.cancel")}
            </Button>
          ) : (
            <Button
              variant="run"
              size="lg"
              onClick={() => source.runExperiment(def, doc)}
              data-handle="experiments:run"
            >
              <Play className="fill-current" />
              {t("experiments.run", { n: def.replications * scenarios.length })}
            </Button>
          )}
        </div>
      </header>

      <section
        aria-labelledby="exp-settings"
        className="grid grid-cols-2 gap-x-10 gap-y-2 surface-card p-4"
      >
        <h3 id="exp-settings" className="col-span-2 mb-1 text-13 font-medium">
          {t("experiments.settings")}
        </h3>
        <Field label={t("experiments.replications")} hint={t("experiments.replicationsHint")}>
          <NumberInput
            aria-label={t("experiments.replications")}
            value={def.replications}
            min={2}
            max={200}
            integer
            unit={t("unit.runs")}
            onChange={(replications) => setDef({ ...def, replications })}
          />
        </Field>
        <Field
          label={t("experiments.seedPolicy")}
          hint={
            def.seedPolicy === "common"
              ? t("experiments.seedCommonHint")
              : t("experiments.seedIndependentHint")
          }
        >
          <Select<SeedPolicy>
            aria-label={t("experiments.seedPolicy")}
            value={def.seedPolicy}
            onValueChange={(seedPolicy) => setDef({ ...def, seedPolicy })}
            items={[
              { value: "common", label: t("experiments.seedCommon") },
              { value: "independent", label: t("experiments.seedIndependent") },
            ]}
          />
        </Field>
        <Field label={t("experiments.horizon")}>
          <DurationField
            label={t("experiments.horizon")}
            value={def.horizon}
            onChange={(horizon) => setDef({ ...def, horizon })}
          />
        </Field>
        <Field
          label={t("experiments.baseSeed")}
          hint={t("experiments.seedRange", {
            from: def.baseSeed,
            to: def.baseSeed + def.replications - 1,
          })}
        >
          <NumberInput
            aria-label={t("experiments.baseSeed")}
            value={def.baseSeed}
            min={0}
            integer
            onChange={(baseSeed) => setDef({ ...def, baseSeed })}
          />
        </Field>
        <Field label={t("experiments.objective")} hint={t("experiments.objectiveHint")}>
          <Select<ObjectiveKey | "none">
            aria-label={t("experiments.objective")}
            value={OBJECTIVE_KEYS.find((k) => def.objectives[k] !== undefined) ?? "none"}
            onValueChange={(key) =>
              setDef({
                ...def,
                objectives: key === "none" ? {} : { [key]: NATURAL_DIRECTION[key] },
              })
            }
            items={[
              ...OBJECTIVE_KEYS.map((k) => ({ value: k, label: t(`experiments.objective.${k}`) })),
              { value: "none" as const, label: t("experiments.objective.none") },
            ]}
          />
        </Field>
        <Field label={t("experiments.warmup")} hint={t("experiments.warmupHint")}>
          <DurationField
            label={t("experiments.warmup")}
            value={def.warmup}
            onChange={(warmup) => setDef({ ...def, warmup })}
          />
        </Field>
      </section>

      <section aria-labelledby="exp-diff" className="flex flex-col gap-2">
        <h3 id="exp-diff" className="text-13 font-medium">
          {t("experiments.diffTitle")}
        </h3>
        <div className="overflow-hidden surface-card">
          <Table className="w-full text-13">
            <TableHeader>
              <TableRow className="h-8 text-left text-12 text-muted-foreground hover:bg-transparent">
                <TableHead
                  className={cx(STICKY_COLUMN, "h-8 px-3 font-normal text-muted-foreground")}
                >
                  {t("experiments.parameter")}
                </TableHead>
                {scenarios.map((s) => (
                  <TableHead
                    key={s.id}
                    className="h-8 min-w-28 px-3 py-1.5 font-normal whitespace-normal text-muted-foreground"
                  >
                    {s.name}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={scenarios.length + 1}
                    className="px-3 py-6 text-center text-muted-foreground"
                  >
                    {t("experiments.noDiff")}
                  </TableCell>
                </TableRow>
              )}
              {rows.map((row) => (
                <TableRow key={row.key} className="h-8 hairline-b last:shadow-none">
                  <TableCell
                    className={cx(
                      STICKY_COLUMN,
                      "min-w-36 px-3 py-1.5 whitespace-normal text-muted-foreground",
                    )}
                  >
                    {doc.blocks[row.object]?.name ?? row.object}
                    <wbr />
                    <span className="text-faint">.{row.parameter}</span>
                  </TableCell>
                  {scenarios.map((s, i) => {
                    const value = row.values[i];
                    return (
                      <TableCell
                        key={s.id}
                        className="min-w-28 px-3 py-1.5 font-mono text-12 whitespace-normal tnum"
                      >
                        {value != null ? (
                          <span className="rounded-chip bg-accent-soft box-decoration-clone px-1.5 py-0.5 text-accent-ink">
                            {value}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">{row.baseline}</span>
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      <section aria-labelledby="exp-progress" className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 id="exp-progress" className="text-13 font-medium">
            {t("experiments.progressTitle")}
          </h3>
          <span className="font-mono text-11 text-faint tnum">{t("experiments.workers")}</span>
        </div>
        <div className="flex flex-col gap-3 surface-card p-4">
          {scenarios.map((s) => {
            const reps = p.replications.filter((r) => r.scenario === s.id);
            const done = reps.filter((r) => r.status === "done").length;
            return (
              <div
                key={s.id}
                className="grid grid-cols-[minmax(0,--spacing(45))_1fr_--spacing(16)] items-center gap-4"
              >
                <span className="truncate text-13" title={s.name}>
                  {s.name}
                </span>
                <div
                  className="flex h-3 gap-0.5"
                  role="progressbar"
                  aria-label={t("experiments.progressOf", { name: s.name })}
                  aria-valuemin={0}
                  aria-valuemax={def.replications}
                  aria-valuenow={done}
                >
                  {Array.from({ length: def.replications }, (_, i) => {
                    const r = reps[i];
                    return (
                      <span
                        // biome-ignore lint/suspicious/noArrayIndexKey: replication slots are positional
                        key={`${s.id}-${i}`}
                        className="relative flex-1 overflow-hidden rounded-meter bg-surface-3"
                      >
                        <span
                          className={cx(
                            "absolute inset-y-0 left-0 transition-[width] duration-150 ease-out",
                            r?.status === "done" ? "bg-busy" : "bg-accent",
                          )}
                          style={{ width: `${Math.round((r?.progress ?? 0) * 100)}%` }}
                        />
                      </span>
                    );
                  })}
                </div>
                <span className="text-right font-mono text-12 text-muted-foreground tnum">
                  {done}/{def.replications}
                </span>
              </div>
            );
          })}
          <div className="flex items-center justify-between pt-1 text-12">
            <span className="text-muted-foreground">
              {p.status === "idle" && t("experiments.statusIdle")}
              {p.status === "running" && t("experiments.statusRunning")}
              {p.status === "completed" && t("experiments.statusCompleted")}
              {p.status === "cancelled" && t("experiments.statusCancelled")}
            </span>
            {p.status === "completed" && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => useUi.getState().setTab("results")}
                data-handle="experiments:open-results"
              >
                {t("experiments.openResults")}
              </Button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
