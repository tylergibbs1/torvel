import { Icon, type IconName } from "@torvel/ui";
import { ApprovalCard, Block, Cursor, Edge, StageFrame, Tabs, Toolbar } from "./parts.tsx";
import { ResultsPanel } from "./ResultsPanel.tsx";
import { BASELINE } from "./results-data.ts";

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

/** The palette's first rows, in the app's two-column order. */
const PALETTE: readonly { label: string; icon: IconName }[] = [
  { label: "Source", icon: "block-source" },
  { label: "Sink", icon: "block-sink" },
  { label: "Queue", icon: "block-queue" },
  { label: "Delay", icon: "block-delay" },
  { label: "Service", icon: "block-processor" },
  { label: "Select Output", icon: "block-router" },
];

/** The project tree's flowchart rows. */
const TREE: readonly { label: string; icon: IconName }[] = [
  { label: "Arrivals", icon: "block-source" },
  { label: "Raw stock", icon: "block-queue" },
  { label: "Cutting", icon: "block-processor" },
  { label: "Buffer", icon: "block-queue" },
  { label: "Assembly", icon: "block-processor" },
  { label: "Shipped", icon: "block-sink" },
];

/** The approval line exactly as the app words a scenario.create with these patches. */
const CHANGE =
  "+ Peak demand, third assembly station: Assembly · Servers 2 → 3, Assembly operators · Capacity 2 → 3";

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

/** The Results view the run lands on, cropped by the window with a fade at its foot. */
function Results() {
  return (
    <div className="fx-results">
      <ResultsPanel />
    </div>
  );
}

/** The left column: the project tree above, the palette docked below it. */
function Side() {
  return (
    <div className="fx-side">
      <div className="fx-tree">
        <div className="fx-panel-title">Projects</div>
        <span className="fx-tree-row">
          <Icon name="chevron-down" size={12} />
          <Icon name="layers" size={12} />
          Main
        </span>
        <span className="fx-tree-row fx-tree-2">
          <Icon name="chevron-down" size={12} />
          Flowchart
        </span>
        {TREE.map((r) => (
          <span key={r.label} className="fx-tree-row fx-tree-3">
            <Icon name={r.icon} size={12} />
            {r.label}
          </span>
        ))}
      </div>
      <div className="fx-palette">
        <div className="fx-panel-title">
          Palette
          <Icon name="chevron-down" size={12} />
        </div>
        <span className="fx-palette-search">
          <Icon name="search" size={12} />
          Search blocks
        </span>
        <span className="fx-palette-group">Process</span>
        <div className="fx-palette-grid">
          {PALETTE.map((p) => (
            <span
              key={p.label}
              className="fx-palette-item"
              data-t={p.label === "Service" ? "palette-service" : undefined}
            >
              <Icon name={p.icon} size={12} />
              <span>{p.label}</span>
            </span>
          ))}
        </div>
      </div>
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
        <Toolbar scenario={BASELINE} />
        <Tabs />
        <div className="fx-body">
          <Side />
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
              <ApprovalCard change={CHANGE} />
            </div>
          </div>
          <Results />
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
              <ApprovalCard change={CHANGE} />
            </div>
          </div>
          <Results />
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
      aria-label="Torvel demo: a production line at peak demand is built and run, Assembly shows as the bottleneck at 98% utilization, an agent proposes a third assembly station, you accept it, and Results reports throughput up 3.6 an hour (95% interval ± 0.2) over 50 replications."
    >
      <Wide />
      <Compact />
    </figure>
  );
}
