import { ExperimentDefinition as ExperimentDefinitionContract } from "@torvel/contracts";
import {
  Button,
  cx,
  Field,
  Icon,
  NumberInput,
  Select,
  SwapLabel,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
} from "@torvel/ui";
import { use, useState } from "react";
import { source } from "../../data/source.ts";
import { experimentCancellable, experimentInFlight } from "../../data/status-sets.ts";
import {
  type Direction,
  OBJECTIVE_KEYS,
  type ObjectiveKey,
  type Scenario,
  type SeedPolicy,
} from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useDoc, useModel } from "../../state/model-store.ts";
import { contractRange } from "../properties/controls.tsx";
import { DurationField } from "../properties/fields.tsx";
import { useExperimentResults } from "../results/results-store.ts";
import { useExperimentDraft } from "./draft-store.ts";
import { ExperimentProgressCard } from "./ExperimentProgress.tsx";
import { SweepHeatmap } from "./GridHeatmap.tsx";
import { parameterRows } from "./parameter-rows.ts";
import { useExperimentProgress } from "./progress-store.ts";
import { SettingsSummary, shownSettings } from "./settings-summary.tsx";

const definitionPromise = source.getExperiment();

/** The server's own limit; two is the fewest that give an interval. */
const REPLICATIONS = contractRange(ExperimentDefinitionContract.shape.replications);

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

export function ExperimentsView() {
  const initial = use(definitionPromise);
  const [def, setDef] = useExperimentDraft(initial);
  const project = useModel((s) => s.project);
  const doc = useDoc();
  const p = useExperimentProgress();
  const scenarios = [def.baseline, ...def.candidates]
    .map((id) => project.scenarios.find((s) => s.id === id))
    .filter((s): s is Scenario => s !== undefined);
  /** Settings stay as the job started with until it ends; Cancel is there from the first moment. */
  const inFlight = experimentInFlight(p);
  const cancellable = experimentCancellable(p);
  const results = useExperimentResults();
  const [editingWanted, setEditing] = useState(false);
  /** A new run is being set up: only then does the header show the editor's draft. */
  const [composingWanted, setComposing] = useState(false);
  const shown = shownSettings({
    composing: composingWanted && !inFlight,
    running: p.status === "idle" ? null : p.settings,
    finished: results?.settings ?? null,
    draft: def,
  });
  const composing = shown.from === "draft";
  const editing = editingWanted && composing;
  /** The intro explains the page until the first experiment has run. */
  const firstVisit = results === null && p.status === "idle";
  const scenarioName = (id: string) => project.scenarios.find((s) => s.id === id)?.name ?? id;

  const rows = parameterRows(scenarios, (o, p) => source.parameterValue(doc, o, p));

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-8 py-6">
      <header className="flex items-start justify-between gap-6">
        <div className="flex flex-col gap-1">
          <h2 className="text-20 font-semibold">{t("experiments.title")}</h2>
          {firstVisit && (
            <p className="max-w-2xl text-13 text-muted-foreground">
              {t("experiments.description")}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {inFlight ? (
            <Button
              variant="secondary"
              size="lg"
              disabled={!cancellable}
              onClick={() => source.cancelExperiment()}
              data-handle="experiments:cancel"
            >
              <Icon name="stop-circle" />
              {t("experiments.cancel")}
            </Button>
          ) : !composing ? (
            <Button
              variant="primary"
              size="lg"
              onClick={() => {
                setComposing(true);
                setEditing(true);
              }}
              data-handle="experiments:new-run"
            >
              {t("experiments.newRun")}
            </Button>
          ) : (
            // Monochrome primary: green belongs to the toolbar's Run alone.
            <Button
              variant="primary"
              size="lg"
              onClick={() => {
                setComposing(false);
                setEditing(false);
                source.runExperiment(def, doc);
              }}
              data-handle="experiments:run"
            >
              <Icon name="play" />
              {scenarios.length === 1
                ? t("experiments.runOne", { replications: replicationCount(def.replications) })
                : t("experiments.run", {
                    replications: replicationCount(def.replications),
                    scenarios: t("experiments.scenarioCount", { count: scenarios.length }),
                  })}
            </Button>
          )}
        </div>
      </header>

      <section aria-labelledby="exp-settings" className="flex flex-col gap-3 surface-card p-4">
        <div className="flex items-center gap-3">
          <h3 id="exp-settings" className="shrink-0 text-13 font-medium">
            {t("experiments.settings")}
          </h3>
          <SettingsSummary shown={shown} />
          {inFlight ? (
            <Tooltip content={t("experiments.lockedReason")} side="top">
              <span
                className="flex shrink-0 items-center gap-1.5 px-2 text-12 text-faint"
                data-handle="experiments:settings-locked"
                // biome-ignore lint/a11y/noNoninteractiveTabindex: the reason is only reachable by focus
                tabIndex={0}
              >
                <Icon name="lock" />
                {t("experiments.locked")}
              </span>
            </Tooltip>
          ) : (
            composing && (
              <Button
                size="sm"
                variant="ghost"
                aria-expanded={editing}
                onClick={() => setEditing(!editing)}
                data-handle="experiments:edit-settings"
              >
                <SwapLabel
                  labels={{ done: t("experiments.editDone"), edit: t("experiments.edit") }}
                  show={editing ? "done" : "edit"}
                />
              </Button>
            )
          )}
        </div>
        {editing && (
          <div className="grid grid-cols-2 gap-x-10 gap-y-2">
            <Field
              label={
                <Hinted
                  text={t("experiments.replications")}
                  hint={t("experiments.replicationsHint")}
                />
              }
            >
              <NumberInput
                aria-label={t("experiments.replications")}
                value={def.replications}
                min={2}
                {...(REPLICATIONS.max === null ? {} : { max: REPLICATIONS.max })}
                integer
                unit={t("unit.runs")}
                onChange={(replications) => setDef({ ...def, replications })}
              />
            </Field>
            <Field
              label={
                <Hinted
                  text={t("experiments.seedPolicy")}
                  hint={
                    def.seedPolicy === "common"
                      ? t("experiments.seedCommonHint")
                      : t("experiments.seedIndependentHint")
                  }
                />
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
              label={
                <Hinted
                  text={t("experiments.baseSeed")}
                  hint={t("experiments.seedRange", {
                    from: def.baseSeed,
                    to: def.baseSeed + def.replications - 1,
                  })}
                />
              }
            >
              <NumberInput
                aria-label={t("experiments.baseSeed")}
                value={def.baseSeed}
                min={0}
                integer
                onChange={(baseSeed) => setDef({ ...def, baseSeed })}
              />
            </Field>
            <Field
              label={
                <Hinted text={t("experiments.objective")} hint={t("experiments.objectiveHint")} />
              }
            >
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
                  ...OBJECTIVE_KEYS.map((k) => ({
                    value: k,
                    label: t(`experiments.objective.${k}`),
                  })),
                  { value: "none" as const, label: t("experiments.objective.none") },
                ]}
              />
            </Field>
            <Field
              label={<Hinted text={t("experiments.warmup")} hint={t("experiments.warmupHint")} />}
            >
              <DurationField
                label={t("experiments.warmup")}
                value={def.warmup}
                onChange={(warmup) => setDef({ ...def, warmup })}
              />
            </Field>
          </div>
        )}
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
                <TableRow key={row.key} className="h-8">
                  <TableCell
                    className={cx(
                      STICKY_COLUMN,
                      "min-w-36 px-3 py-1 whitespace-normal text-muted-foreground",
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
                        className="min-w-28 px-3 py-1 font-mono text-12 whitespace-normal tnum"
                      >
                        {value != null ? (
                          <span className="rounded-chip bg-surface-3 box-decoration-clone px-1.5 py-0.5 text-fg">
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

      <ExperimentProgressCard
        progress={p}
        idle={{ scenarios, replications: def.replications }}
        nameOf={scenarioName}
      />

      {/* The previous sweep stays while a new one runs, dimmed, so nothing jumps when it ends. */}
      {results && (
        <div
          className={inFlight ? "opacity-50 transition-opacity" : "transition-opacity"}
          aria-busy={inFlight}
          data-handle="experiments:previous-sweep"
        >
          <SweepHeatmap results={results} />
        </div>
      )}
    </div>
  );
}

/** A field label whose explanation lives in a tooltip on an (i), not in a paragraph under the field. */
function Hinted({ text, hint }: { text: string; hint: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className="truncate">{text}</span>
      <Tooltip content={<span className="max-w-xs">{hint}</span>} side="top">
        <Icon name="info" className="shrink-0 text-faint" label={hint} tabIndex={0} />
      </Tooltip>
    </span>
  );
}

const replicationCount = (count: number) => t("experiments.replicationCount", { count });
