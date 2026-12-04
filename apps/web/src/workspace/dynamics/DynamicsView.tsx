import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Icon,
  SegmentedControl,
  Tooltip,
} from "@torvel/ui";
import { SECONDS_PER_UNIT } from "../../data/distribution.ts";
import type { DynamicsDocument } from "../../data/dynamics.ts";
import { t } from "../../locales/t.ts";
import { useModel } from "../../state/model-store.ts";
import { DynamicsSkeleton } from "../skeletons.tsx";
import { useApply } from "./fields.tsx";
import { newAbmModel, newSdModel } from "./ops.ts";
import { StatechartEditor } from "./StatechartEditor.tsx";
import { StockFlowEditor } from "./StockFlowEditor.tsx";
import { type DynamicsPane, followDynamics, runDynamics, useDynamics } from "./store.ts";
import { TimePlots } from "./TimePlots.tsx";

const PANES: readonly { value: DynamicsPane; label: () => string }[] = [
  { value: "stockFlow", label: () => t("dynamics.stockFlow") },
  { value: "statechart", label: () => t("dynamics.statecharts") },
  { value: "plots", label: () => t("dynamics.plots") },
];

/**
 * The project's system dynamics and agent-based parts: a stock-and-flow diagram, statecharts with
 * their populations, and time plots of a run with the process model. Every edit is one
 * dynamics.apply on the server, so it is one undo step and agents see it at once.
 */
export function DynamicsView() {
  followDynamics();
  const load = useDynamics((s) => s.load);
  const pane = useDynamics((s) => s.pane);
  const setPane = useDynamics((s) => s.setPane);
  const running = useDynamics((s) => s.run.kind === "running");
  if (load.kind === "loading") return <DynamicsSkeleton />;
  if (load.kind === "offline" || load.kind === "failed") {
    return (
      <div className="mx-auto max-w-xl px-8 py-6" data-handle="dynamics:unavailable">
        <Alert>
          <AlertTitle>{t("dynamics.unavailable")}</AlertTitle>
          <AlertDescription>
            {load.kind === "offline" ? t("dynamics.offline") : load.message}
          </AlertDescription>
        </Alert>
      </div>
    );
  }
  const { document: doc, issues } = load.state;
  return (
    <div className="absolute inset-0 flex flex-col bg-bg">
      <div className="flex h-10 shrink-0 items-center gap-3 bg-surface-1 px-3 hairline-b">
        <SegmentedControl
          aria-label={t("dynamics.panes")}
          data-handle="dynamics:panes"
          size="sm"
          value={pane}
          onValueChange={setPane}
          options={PANES.map((p) => ({ value: p.value, label: p.label() }))}
        />
        <span className="flex-1" />
        <span className="w-28 text-right">
          {issues.length > 0 && (
            <Tooltip content={issues.map((i) => `${i.path}: ${i.message}`).join("\n")}>
              <span data-handle="dynamics:issues">
                <Badge tone="warning">{t("dynamics.issues", { count: issues.length })}</Badge>
              </span>
            </Tooltip>
          )}
        </span>
        <Button
          size="sm"
          data-handle="dynamics:run"
          disabled={running || (doc.model.sd === undefined && doc.model.abm === undefined)}
          onClick={() => void runDynamics()}
        >
          <Icon name="play" size={12} />
          {t("dynamics.run")}
        </Button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        <Pane pane={pane} doc={doc} />
      </div>
    </div>
  );
}

function Pane({ pane, doc }: { pane: DynamicsPane; doc: DynamicsDocument }) {
  if (pane === "plots") return <TimePlots doc={doc} />;
  if (pane === "stockFlow") {
    return doc.model.sd === undefined ? (
      <Start pane={pane} />
    ) : (
      <StockFlowEditor doc={doc} sd={doc.model.sd} />
    );
  }
  return doc.model.abm === undefined ? (
    <Start pane={pane} />
  ) : (
    <StatechartEditor doc={doc} abm={doc.model.abm} />
  );
}

/** No model of this kind yet: one line on what it is for, and a button that starts one. */
function Start({ pane }: { pane: "stockFlow" | "statechart" }) {
  const apply = useApply();
  const horizon = useModel((s) => s.project.runSettings.horizon);
  const hours = (horizon.value * SECONDS_PER_UNIT[horizon.unit]) / 3600;
  return (
    <div
      className="mx-auto flex max-w-md flex-col items-center gap-3 px-8 py-16 text-center"
      data-handle={`dynamics:start:${pane}`}
    >
      <p className="text-13 text-muted-foreground">
        {t(pane === "stockFlow" ? "dynamics.startSd" : "dynamics.startAbm")}
      </p>
      <Button
        variant="secondary"
        size="sm"
        data-handle="dynamics:start"
        onClick={() =>
          void apply([
            pane === "stockFlow"
              ? { op: "set_sd", model: newSdModel(hours) }
              : { op: "set_abm", model: newAbmModel(hours) },
          ])
        }
      >
        <Icon name="plus" size={12} />
        {t(pane === "stockFlow" ? "dynamics.addSd" : "dynamics.addAbm")}
      </Button>
    </div>
  );
}
