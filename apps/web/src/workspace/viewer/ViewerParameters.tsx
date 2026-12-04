import type { ViewerParameterState } from "@torvel/contracts";
import { Button, Field, Icon, NumberInput, Pressable, Section, useToast } from "@torvel/ui";
import { t } from "../../locales/t.ts";
import { useModel } from "../../state/model-store.ts";
import { type RunPhaseKind, useRunPhase } from "../../state/run-phase.ts";
import { useUi } from "../../state/ui-store.ts";
import { runCopy } from "../run-copy.ts";
import { resetViewer, setViewerValue, useViewer, viewerStore } from "./viewer-store.ts";

/**
 * In a project opened read-only, the parameters the project lets a viewer change: live inputs
 * among the disabled ones. With `objectId`, only that block's; without, all of them, with Reset
 * and Export as Scenario. A change applies to the next run, never to one already going, and
 * never to the saved project; each row says what the current or last run used when it differs.
 */
export function ViewerParameters({ objectId }: { objectId?: string }) {
  const scenario = useUi((s) => s.scenario);
  const phase = useRunPhase().kind;
  const load = useViewer(scenario, phase);
  const whole = objectId === undefined;

  if (load.kind === "loading") {
    return whole ? (
      <Section title={t("viewer.params.title")} data-handle="viewer:params">
        <p className="text-12 text-faint" role="status">
          {t("viewer.params.loading")}
        </p>
      </Section>
    ) : null;
  }
  if (load.kind === "failed") {
    return (
      <Section title={t("viewer.params.title")} data-handle="viewer:params">
        <p role="alert" className="flex items-start gap-1 text-12 text-danger">
          <Icon name="alert" size={12} className="mt-0.5 shrink-0" />
          <span className="min-w-0">{t("viewer.params.failed", { reason: load.message })}</span>
        </p>
        <Button size="sm" className="self-start" onClick={() => void resetViewer(scenario)}>
          {t("viewer.params.retry")}
        </Button>
      </Section>
    );
  }
  const rows = load.state.parameters.filter((p) => whole || p.objectId === objectId);
  if (rows.length === 0 && !whole) return null;
  const changed = load.state.parameters.some((p) => p.changed);
  const nothingChanged = changed ? undefined : t("viewer.params.nothingChanged");
  return (
    <Section title={t("viewer.params.title")} data-handle="viewer:params">
      {rows.length === 0 ? (
        <p className="text-12 text-faint">{t("viewer.params.none")}</p>
      ) : (
        rows.map((p) => <ParameterRow key={p.id} scenario={scenario} phase={phase} parameter={p} />)
      )}
      {whole && rows.length > 0 && (
        <div className="flex gap-2 pt-1">
          <Button
            size="sm"
            disabledReason={nothingChanged}
            data-handle="viewer:reset"
            onClick={() => void resetViewer(scenario)}
          >
            {t("viewer.params.resetAll")}
          </Button>
          <Button
            size="sm"
            disabledReason={nothingChanged}
            data-handle="viewer:export"
            onClick={() => viewerStore.setState({ exporting: true })}
          >
            {t("viewer.params.export")}
          </Button>
        </div>
      )}
    </Section>
  );
}

function ParameterRow({
  scenario,
  phase,
  parameter: p,
}: {
  scenario: string;
  phase: RunPhaseKind;
  parameter: ViewerParameterState;
}) {
  const toast = useToast();
  const scenarioName = useModel(
    (s) => s.project.scenarios.find((x) => x.id === scenario)?.name ?? scenario,
  );
  const set = async (value: number | null) => {
    const refused = await setViewerValue(scenario, p.id, value);
    if (refused !== null) toast({ title: t("viewer.params.refused"), description: refused });
  };
  return (
    <Field
      label={p.label}
      data-handle={`viewer:param:${p.id}`}
      derived={runCopy(phase).parameter(p, scenarioName)}
      {...(p.changed
        ? {
            action: (
              <Pressable
                variant="link"
                className="text-12"
                data-handle={`viewer:param:${p.id}:reset`}
                onClick={() => void set(null)}
              >
                {t("viewer.params.resetOne")}
              </Pressable>
            ),
          }
        : {})}
    >
      <NumberInput
        aria-label={p.label}
        value={p.value ?? p.range.min}
        min={p.range.min}
        max={p.range.max}
        integer={p.range.integer}
        {...(p.range.unit ? { unit: p.range.unit } : {})}
        onChange={(v) => void set(v)}
      />
    </Field>
  );
}
