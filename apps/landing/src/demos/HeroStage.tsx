import { Icon, type IconName } from "@torvel/ui";
import { ApprovalCard, Block, Cursor, Edge, Kpi, StageFrame, Tabs, Toolbar } from "./parts.tsx";

/**
 * The hero demo: build a line, run it, see the bottleneck, accept the agent's scenario, read the
 * verdict. Two designs share one script (src/demos/hero.ts): `wide` for desktop and `compact`
 * for a phone column. The markup is the poster frame: the bottleneck lit and the agent's change
 * waiting, which is what reduced motion and the first paint show.
 */

const POSTER = {
  "data-placed": "",
  "data-running": "",
  "data-blocked": "",
  "data-util": "",
  "data-propose": "",
  "data-view": "process",
} as const;

const PALETTE: readonly { label: string; icon: IconName }[] = [
  { label: "Source", icon: "block-source" },
  { label: "Queue", icon: "block-queue" },
  { label: "Service", icon: "block-processor" },
  { label: "Delay", icon: "block-delay" },
  { label: "Select Output", icon: "block-router" },
  { label: "Sink", icon: "block-sink" },
];

const CHANGE = ["Assembly · Capacity 2 → 3", "Operators · Capacity 2 → 3"];

/** The buffer's occupancy against its capacity of 10; full is what blocks Cutting. */
function BufferCount() {
  return (
    <span className="fx-count fx-mono">
      <span data-v="buf">10</span>/10
    </span>
  );
}

function RunStrip() {
  return (
    <div className="fx-strip">
      <span className="fx-strip-state">
        <span className="fx-strip-running">
          <Icon name="play" size={12} />
          Running
        </span>
        <span className="fx-strip-ready">Ready</span>
      </span>
      <span className="fx-mono" data-v="clock">
        06:41:12
      </span>
      <span className="fx-strip-kpi">
        Throughput{" "}
        <span className="fx-mono" data-v="tput">
          10.7
        </span>
        <span className="fx-unit">/h</span>
      </span>
      <span className="fx-strip-kpi">
        WIP{" "}
        <span className="fx-mono" data-v="wip">
          24
        </span>
      </span>
      <span className="fx-strip-track" aria-hidden>
        <span className="fx-strip-fill" />
      </span>
    </div>
  );
}

function ColourBy() {
  return (
    <div className="fx-colourby">
      <span className="fx-chip" data-t="colour">
        Colour by: <span className="fx-colour-state">State</span>
        <span className="fx-colour-util">Utilization</span>
      </span>
      <span className="fx-legend" aria-hidden>
        <span>0%</span>
        <span className="fx-ramp" />
        <span>100%</span>
      </span>
    </div>
  );
}

function Callout() {
  return (
    <div className="fx-callout">
      <span className="fx-callout-name">Assembly</span>
      <span className="fx-mono">98% utilized</span>
    </div>
  );
}

function Verdict({ compact = false }: { compact?: boolean }) {
  return (
    <div className="fx-results">
      <div className="fx-verdict">
        Best observed on Throughput: third assembly station, +3.6 /h vs baseline (95% CI ± 0.2 /h).
      </div>
      <div className="fx-verdict-sub">Holm-adjusted, 1 comparison · 50 replications × 2</div>
      <div className="fx-kpis">
        <Kpi label="Throughput" value="14.2" unit="/h" delta="+3.6 ± 0.2 /h vs baseline, better" />
        <Kpi label="Mean WIP" value="10.4" unit="entities" delta="−27.3 ± 1.9 vs baseline" />
        {!compact && (
          <>
            <Kpi label="Mean cycle time" value="41.0" unit="min" delta="−107.7 ± 6.9 min" />
            <Kpi label="Mean station utilization" value="68.9" unit="%" delta="+5.4 ± 1.1 pp" />
          </>
        )}
      </div>
    </div>
  );
}

function Progress() {
  return (
    <div className="fx-progress">
      <span>Running 50 replications × 2 scenarios</span>
      <span className="fx-progress-track">
        <span className="fx-progress-fill" />
      </span>
    </div>
  );
}

function Wide() {
  // Canvas pixels. Six blocks on one row, 132 wide with an 18 px gap.
  const xs = [23, 173, 323, 473, 623, 773];
  const y = 120;
  const mid = y + 20;
  return (
    <StageFrame w={1120} h={620} layout="wide" attrs={POSTER} className="hx">
      <div className="fx-window" style={{ width: 1120, height: 620 }}>
        <Toolbar />
        <Tabs />
        <div className="fx-body">
          <div className="fx-palette">
            <div className="fx-panel-title">Palette</div>
            {PALETTE.map((p) => (
              <span
                key={p.label}
                className="fx-palette-item"
                data-t={p.label === "Service" ? "palette-service" : undefined}
              >
                <Icon name={p.icon} size={12} />
                {p.label}
              </span>
            ))}
          </div>
          <div className="fx-canvas" data-t="canvas">
            <Block id="arrivals" kind="source" name="Arrivals" x={xs[0] ?? 0} y={y} w={132} />
            <Block id="raw" kind="queue" name="Raw stock" x={xs[1] ?? 0} y={y} w={132} />
            <Block
              id="cutting"
              kind="processor"
              name="Cutting"
              x={xs[2] ?? 0}
              y={y}
              w={132}
              states
            />
            <Block
              id="buffer"
              kind="queue"
              name="Buffer"
              x={xs[3] ?? 0}
              y={y}
              w={132}
              extra={<BufferCount />}
            />
            <Block
              id="assembly"
              kind="processor"
              name="Assembly"
              x={xs[4] ?? 0}
              y={y}
              w={132}
              states
            />
            <Block id="shipped" kind="sink" name="Shipped" x={xs[5] ?? 0} y={y} w={132} />
            <Block
              id="operators"
              kind="resourcePool"
              name="Operators"
              x={xs[4] ?? 0}
              y={y + 84}
              w={132}
            />
            <span
              className="fx-pool-link"
              style={{ left: (xs[4] ?? 0) + 66, top: y + 40, height: 44 }}
            />
            <span className="fx-slot" data-t="slot" style={{ left: xs[4], top: y }} />
            {xs.slice(0, 5).map((x, i) => (
              <Edge key={x} id={`e${i}`} x1={x + 132} y1={mid} x2={x + 150} y2={mid} />
            ))}
            <div className="fx-callout-anchor" style={{ left: xs[4], top: y - 58 }}>
              <Callout />
            </div>
            <ColourBy />
            <div className="fx-dock">
              <ApprovalCard lines={CHANGE} />
              <Progress />
            </div>
          </div>
          <Verdict />
        </div>
        <RunStrip />
      </div>
      <span className="fx-ghost" aria-hidden>
        <Icon name="block-processor" size={12} />
        Service
      </span>
      <Cursor />
    </StageFrame>
  );
}

function Compact() {
  const x = 24;
  const ys = [56, 132, 208, 284];
  return (
    <StageFrame w={360} h={690} layout="compact" attrs={POSTER} className="hx">
      <div className="fx-window" style={{ width: 360, height: 690 }}>
        <Toolbar compact />
        <Tabs only={["process", "3d", "results"]} />
        <div className="fx-body">
          <div className="fx-canvas" data-t="canvas">
            <Block
              id="cutting"
              kind="processor"
              name="Cutting"
              x={x}
              y={ys[0] ?? 0}
              w={168}
              states
            />
            <Block
              id="buffer"
              kind="queue"
              name="Buffer"
              x={x}
              y={ys[1] ?? 0}
              w={168}
              extra={<BufferCount />}
            />
            <Block
              id="assembly"
              kind="processor"
              name="Assembly"
              x={x}
              y={ys[2] ?? 0}
              w={168}
              states
            />
            <Block id="shipped" kind="sink" name="Shipped" x={x} y={ys[3] ?? 0} w={168} />
            <span className="fx-slot" data-t="slot" style={{ left: x, top: ys[2], width: 168 }} />
            {ys.slice(0, 3).map((y, i) => (
              <Edge key={y} id={`e${i + 2}`} x1={x + 84} y1={y + 40} x2={x + 84} y2={y + 76} />
            ))}
            <div className="fx-callout-anchor" style={{ left: x + 180, top: (ys[2] ?? 0) + 2 }}>
              <Callout />
            </div>
            <ColourBy />
            <div className="fx-dock">
              <ApprovalCard lines={CHANGE} />
              <Progress />
            </div>
          </div>
          <Verdict compact />
        </div>
        <RunStrip />
      </div>
      <Cursor />
    </StageFrame>
  );
}

export function HeroStage() {
  return (
    <figure
      className="fx-demo"
      data-demo="hero"
      aria-label="Torvel demo: a production line is built and run, Assembly shows as the bottleneck at 98% utilization, an agent proposes a third assembly station, you accept it, and Results reports throughput up 3.6 parts an hour (95% CI ± 0.2), Holm-adjusted."
    >
      <Wide />
      <Compact />
    </figure>
  );
}
