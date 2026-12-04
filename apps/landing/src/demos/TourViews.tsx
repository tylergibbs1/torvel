import { Icon } from "@torvel/ui";
import { Block } from "./parts.tsx";

/**
 * The app-side views of the feature tour. Each shows what Torvel displays when the agent's call
 * on the left lands; `data-p3` and later flags on the stage reveal the change.
 */

/** Buffer feeding Assembly, with Assembly 2 added beside it, then Inspection. */
export function ProcessMini() {
  return (
    <div className="tv-box tv-process" style={{ width: 444, height: 170 }}>
      <svg className="tv-wires" width="444" height="170" aria-hidden>
        <path d="M128 85 H144 V40 H160" className="tv-wire" />
        <path d="M288 40 H300 V85 H316" className="tv-wire" />
        <path d="M128 85 H144 V130 H160" className="tv-wire tv-wire-new" pathLength={1} />
        <path d="M288 130 H300 V85 H316" className="tv-wire tv-wire-new" pathLength={1} />
      </svg>
      <Block id="buffer" kind="queue" name="Buffer" x={0} y={65} w={128} />
      <Block id="assembly" kind="processor" name="Assembly" x={160} y={20} w={128} />
      <div className="tv-new">
        <Block id="assembly2" kind="processor" name="Assembly 2" x={160} y={110} w={128} />
      </div>
      <Block id="inspection" kind="processor" name="Inspection" x={316} y={65} w={128} />
    </div>
  );
}

/** Properties of the operators pool, with the day's shifts drawn under the schedule field. */
export function ShiftsView() {
  return (
    <div className="tv-props">
      <div className="tv-props-head">
        <Icon name="block-resource-pool" size={16} />
        <div>
          <div className="tv-props-name">Assembly operators</div>
          <div className="tv-props-kind">Resource pool</div>
        </div>
      </div>
      <div className="tv-row">
        <span className="tv-label">Capacity</span>
        <span className="tv-field fx-mono">2</span>
      </div>
      <div className="tv-row tv-row-change">
        <span className="tv-label">Schedule</span>
        <span className="tv-field">
          <span className="tv-before">Always available</span>
          <span className="tv-after">Two shifts, 06:00–22:00</span>
        </span>
      </div>
      <div className="tv-day" aria-hidden>
        <div className="tv-day-track">
          <span className="tv-shift" style={{ left: "25%", width: "33.333%" }} />
          <span className="tv-shift tv-shift-2" style={{ left: "58.333%", width: "33.333%" }} />
        </div>
        <div className="tv-day-ticks fx-mono">
          <span style={{ left: "0%" }}>00</span>
          <span style={{ left: "25%" }}>06</span>
          <span style={{ left: "58.333%" }}>14</span>
          <span style={{ left: "91.667%" }}>22</span>
        </div>
      </div>
    </div>
  );
}

/** The floor plan at 24 px a metre: Cutting, the new conveyor with parts on it, the buffer. */
export function ConveyorView() {
  return (
    <div className="tv-box tv-plan" style={{ width: 420, height: 210 }}>
      <div className="tv-station" style={{ left: 72, top: 60, width: 96, height: 72 }}>
        <span>Cutting</span>
      </div>
      <div className="tv-conveyor" style={{ left: 168, top: 84, width: 72, height: 24 }}>
        <span className="tv-item" />
        <span className="tv-item" />
        <span className="tv-item" />
        <span className="tv-conveyor-label">Conveyor to assembly · 3 m</span>
      </div>
      <div className="tv-station" style={{ left: 240, top: 72, width: 96, height: 48 }}>
        <span>Buffer</span>
      </div>
      <span className="tv-scale fx-mono">5 m</span>
    </div>
  );
}

/** Replications filling for both scenarios, then the judged result. */
export function ExperimentView() {
  return (
    <div className="tv-exp">
      <div className="tv-exp-title">Third station vs baseline</div>
      <div className="tv-exp-settings">50 runs × 2 scenarios · 16 h · warm-up 1 h · seeds 1–50</div>
      {["Baseline", "Third assembly station"].map((name) => (
        <div key={name} className="tv-rep">
          <span className="tv-rep-name">{name}</span>
          <span className="tv-rep-track">
            <span className="tv-rep-fill" />
          </span>
          <span className="tv-rep-count fx-mono">50/50</span>
        </div>
      ))}
      <div className="tv-exp-verdict">
        <div className="tv-exp-headline">
          Throughput +3.6 /h vs baseline <span className="fx-mono">(95% CI ± 0.2)</span>, better
        </div>
        <div className="tv-exp-family">Holm-adjusted, 1 comparison</div>
      </div>
    </div>
  );
}

const REPORT_SECTIONS = ["Inputs", "Run configuration", "Uncertainty", "Limitations", "Provenance"];

/** The exported HTML report, and the file it was written to. */
export function ReportView() {
  return (
    <div className="tv-report-wrap">
      <div className="tv-report">
        <div className="tv-report-title">Third station vs baseline</div>
        <div className="tv-report-sub">Experiment report · 50 replications × 2 scenarios</div>
        {REPORT_SECTIONS.map((s, i) => (
          <div key={s} className="tv-report-section">
            <div className="tv-report-h">{s}</div>
            <span className="tv-bar" style={{ width: `${[72, 58, 80, 64, 50][i]}%` }} />
          </div>
        ))}
      </div>
      <div className="tv-file">
        <Icon name="download" size={12} />
        <span className="fx-mono">reports/third-station.html</span>
      </div>
    </div>
  );
}
