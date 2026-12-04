import { Icon } from "@torvel/ui";
import { jsonLines } from "./json-lines.ts";
import { ApprovalCard, Cursor, StageFrame, Tabs, Toolbar } from "./parts.tsx";
import { ConveyorView, ExperimentView, ProcessMini, ReportView, ShiftsView } from "./TourViews.tsx";
import { TOUR, type TourStep } from "./tour-calls.ts";

/** The poster: the first step finished. */
const POSTER = {
  "data-step": "blocks",
  "data-p1": "",
  "data-p2": "",
  "data-p3": "",
  "data-p5": "",
};

function Transcript({ step }: { step: TourStep }) {
  return (
    <div className="tr" data-transcript={step.id}>
      <div className="tr-ask">{step.ask}</div>
      <div className="tr-call">
        <div className="tr-call-head">
          <Icon name="plug" size={12} />
          <span>
            torvel · <span className="tr-command">{step.call.command}</span>
          </span>
          <span className="tr-status" aria-hidden>
            <span className="tr-spin" />
            <Icon name="check" size={12} />
          </span>
        </div>
        <pre className="tr-json">
          {jsonLines(step.call.input).map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: lines are static and never reorder
            <span key={i} className="tr-line" data-line={i}>
              {line.map((t, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: tokens are static and never reorder
                <span key={j} className={`tj-${t.kind}`}>
                  {t.text}
                </span>
              ))}
              {"\n"}
            </span>
          ))}
        </pre>
      </div>
      <div className="tr-done">{step.done}</div>
    </div>
  );
}

function AgentPane() {
  return (
    <div className="tr-pane">
      <div className="tr-pane-head">
        <Icon name="agent" size={12} />
        <span>Your agent</span>
        <span className="tr-pane-mcp">MCP · torvel</span>
      </div>
      <div className="tr-feed">
        {TOUR.map((s) => (
          <Transcript key={s.id} step={s} />
        ))}
      </div>
    </div>
  );
}

function AppWindow({ compact }: { compact: boolean }) {
  return (
    <div className="tr-window">
      <Toolbar compact={compact} />
      <Tabs only={compact ? ["process", "layout", "experiments", "results"] : undefined} />
      <div className="tr-view-area">
        <div className="tr-view" data-view-for="blocks scenario">
          <ProcessMini />
          <div className="tr-approval">
            <ApprovalCard change="+ Peak demand, third assembly station: Assembly · Servers 2 → 3, Assembly operators · Capacity 2 → 3" />
          </div>
        </div>
        <div className="tr-view" data-view-for="shifts">
          <ShiftsView />
        </div>
        <div className="tr-view" data-view-for="conveyor">
          <ConveyorView />
        </div>
        <div className="tr-view" data-view-for="experiment">
          <ExperimentView />
        </div>
        <div className="tr-view" data-view-for="report">
          <ReportView />
        </div>
      </div>
    </div>
  );
}

function Design({ compact }: { compact: boolean }) {
  return (
    <StageFrame
      w={compact ? 360 : 1120}
      h={compact ? 720 : 560}
      layout={compact ? "compact" : "wide"}
      attrs={POSTER}
      className="tr-stage"
    >
      <AppWindow compact={compact} />
      <AgentPane />
      <Cursor />
    </StageFrame>
  );
}

/** The feature tour: tabs, then the agent pane beside the app it is driving. */
export function TourStage() {
  return (
    <div className="tour" data-demo="tour">
      <div className="tour-tabs" role="tablist" aria-label="Features">
        {TOUR.map((s, i) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            className="tour-tab"
            data-tour-tab={s.id}
            aria-selected={i === 0}
            tabIndex={i === 0 ? 0 : -1}
            aria-controls="tour-panel"
          >
            <span className="tour-tab-label">{s.label}</span>
            <span className="tour-tab-bar" aria-hidden />
          </button>
        ))}
      </div>
      <figure
        className="fx-demo tour-figure"
        id="tour-panel"
        role="tabpanel"
        aria-label={`${TOUR[0]?.label}: ${TOUR[0]?.ask}`}
      >
        <Design compact={false} />
        <Design compact />
      </figure>
    </div>
  );
}
