import type { ViewerParameterState } from "@torvel/contracts";
import { Button, Field, Icon, NumberInput, Pressable, Section, useToast } from "@torvel/ui";
import { t } from "../../locales/t.ts";
import { useUi } from "../../state/ui-store.ts";
import { resetViewer, setViewerValue, useViewer, viewerStore } from "./viewer-store.ts";

/**
 * In a project opened read-only, the parameters the project lets a viewer change: live inputs
 * among the disabled ones. With `objectId`, only that block's; without, all of them, with Reset
 * and Export as Scenario. Changes apply to runs at once and never to the saved project.
 */
export function ViewerParameters({ objectId }: { objectId?: string }) {
  const scenario = useUi((s) => s.scenario);
  const load = useViewer(scenario);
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
        rows.map((p) => <ParameterRow key={p.id} scenario={scenario} parameter={p} />)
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
  parameter: p,
}: {
  scenario: string;
  parameter: ViewerParameterState;
}) {
  const toast = useToast();
  const set = async (value: number | null) => {
    const refused = await setViewerValue(scenario, p.id, value);
    if (refused !== null) toast({ title: t("viewer.params.refused"), description: refused });
  };
  const range = t(p.range.integer ? "viewer.params.rangeWhole" : "viewer.params.range", {
    min: p.range.min,
    max: p.range.max,
  });
  return (
    <Field
      label={p.label}
      data-handle={`viewer:param:${p.id}`}
      derived={p.changed ? t("viewer.params.saved", { value: p.saved ?? "—" }) : range}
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
