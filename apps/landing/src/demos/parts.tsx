import { Icon, type IconName, Logo, StatusDot } from "@torvel/ui";
import type { ReactNode } from "react";

/**
 * Small pieces of the faux Torvel window, drawn with the app's tokens, icons and state glyphs
 * so the demos look like the product. They render once at build time; src/demos/*.ts animate
 * them by setting data attributes.
 */

export type BlockKind =
  | "source"
  | "queue"
  | "processor"
  | "sink"
  | "transportLink"
  | "resourcePool";

const KIND_ICON: Readonly<Record<BlockKind, IconName>> = {
  source: "block-source",
  queue: "block-queue",
  processor: "block-processor",
  sink: "block-sink",
  transportLink: "block-transport-link",
  resourcePool: "block-resource-pool",
};

/** A flowchart block at canvas position (x, y): icon, name, and every state glyph, one shown. */
export function Block({
  id,
  kind,
  name,
  x,
  y,
  w = 150,
  extra,
  states = false,
}: {
  id: string;
  kind: BlockKind;
  name: string;
  x: number;
  y: number;
  w?: number;
  extra?: ReactNode;
  /** Draw the live-state glyphs (only blocks that run in a demo need them). */
  states?: boolean;
}) {
  return (
    <div className="fx-block" data-block={id} style={{ left: x, top: y, width: w }}>
      <span className="fx-stripe" aria-hidden />
      <span className="fx-kind">
        <Icon name={KIND_ICON[kind]} size={12} />
      </span>
      <span className="fx-name">{name}</span>
      {extra}
      {states && (
        <span className="fx-states" aria-hidden>
          <StatusDot state="busy" />
          <StatusDot state="blocked" />
        </span>
      )}
    </div>
  );
}

/** A straight connector with an arrowhead, from (x1, y1) to (x2, y2) in canvas pixels. */
export function Edge({
  id,
  x1,
  y1,
  x2,
  y2,
}: {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
  return (
    <div
      className="fx-edge"
      data-edge={id}
      style={{
        left: x1,
        top: y1,
        width: len,
        transform: `rotate(${angle}deg)`,
        ["--len" as string]: `${len}px`,
      }}
      aria-hidden
    >
      <span className="fx-edge-line" />
      <span className="fx-part" />
      <span className="fx-part" />
    </div>
  );
}

type TabId = "process" | "layout" | "3d" | "experiments" | "results";

const TABS: readonly { id: TabId; label: string; icon: IconName }[] = [
  { id: "process", label: "Process", icon: "flowchart" },
  { id: "layout", label: "Layout", icon: "grid" },
  { id: "3d", label: "3D", icon: "cube" },
  { id: "experiments", label: "Experiments", icon: "experiment" },
  { id: "results", label: "Results", icon: "report" },
];

/** The workspace tabs; `only` keeps a subset for narrow frames. */
export function Tabs({ only }: { only?: readonly TabId[] | undefined }) {
  return (
    <div className="fx-tabs">
      {TABS.filter((t) => !only || only.includes(t.id)).map((t) => (
        <span key={t.id} className="fx-tab" data-tab={t.id} data-t={`tab-${t.id}`}>
          <Icon name={t.icon} size={12} />
          {t.label}
        </span>
      ))}
    </div>
  );
}

/** The top toolbar: project, scenario, Run, search and the agent chip. */
export function Toolbar({ compact = false }: { compact?: boolean }) {
  return (
    <div className="fx-toolbar">
      <span className="fx-project">
        <Logo size={16} label="Torvel" />
        <span>Production line</span>
      </span>
      {!compact && <span className="fx-scenario">Baseline</span>}
      <span className="fx-run-group">
        <span className="fx-run" data-t="run">
          <span className="fx-run-play">
            <Icon name="play" size={12} />
            Run
          </span>
          <span className="fx-run-pause">
            <Icon name="pause" size={12} />
            Pause
          </span>
        </span>
        {!compact && <span className="fx-speed">×1000</span>}
      </span>
      {!compact && (
        <span className="fx-search">
          <Icon name="search" size={12} />
          Search or run…
        </span>
      )}
      <span className="fx-agent">
        <Icon name="shield" size={12} />
        <span>my-agent</span>
        <span className="fx-waiting">
          <span className="fx-sep">· </span>1 waiting
        </span>
      </span>
    </div>
  );
}

/** The approval card an agent's proposed edit raises in the app. */
export function ApprovalCard({ lines }: { lines: readonly string[] }) {
  return (
    <div className="fx-approval" data-card="approval">
      <div className="fx-approval-title">my-agent wants to make a change</div>
      <div className="fx-approval-scenario">Third assembly station</div>
      {lines.map((l) => (
        <div key={l} className="fx-approval-line">
          {l}
        </div>
      ))}
      <div className="fx-approval-actions">
        <span className="fx-btn fx-btn-primary" data-t="accept">
          Accept
        </span>
        <span className="fx-btn">Reject</span>
        <span className="fx-btn fx-btn-ghost">Review</span>
        <span className="fx-accepted">
          <Icon name="check" size={12} />
          Accepted
        </span>
      </div>
    </div>
  );
}

/** One KPI cell of the Results view: label, big value with a small unit, the judged change. */
export function Kpi({
  label,
  value,
  unit,
  delta,
}: {
  label: string;
  value: string;
  unit: string;
  delta: string;
}) {
  return (
    <div className="fx-kpi">
      <div className="fx-kpi-label">{label}</div>
      <div className="fx-kpi-value">
        <span data-roll={value}>{value}</span>
        <span className="fx-kpi-unit">{unit}</span>
      </div>
      <div className="fx-kpi-delta">{delta}</div>
      <div className="fx-kpi-family">Holm-adjusted, 1 comparison</div>
    </div>
  );
}

/** The pointer the demos move; drawn once, positioned by src/demos/stage.ts. */
export function Cursor() {
  return (
    <svg className="fx-cursor" width="18" height="22" viewBox="0 0 18 22" aria-hidden>
      <path
        d="M1.5 1.5v16.2l4.4-4.1 2.9 6.6 2.9-1.3-2.8-6.4h6.1z"
        fill="#fff"
        stroke="#09090b"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * A fixed-size design (`w` × `h` px) inside a frame that keeps its aspect ratio; the stage is
 * scaled to the frame's width (src/demos/stage.ts, and the inline script in index.html before
 * first paint). `layout` picks which frame shows at a width (app.css).
 */
export function StageFrame({
  w,
  h,
  layout,
  attrs,
  className,
  children,
}: {
  w: number;
  h: number;
  layout: "wide" | "compact" | "only";
  attrs?: Readonly<Record<string, string>>;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className="fx-frame" data-layout={layout} style={{ aspectRatio: `${w} / ${h}` }}>
      <div
        className={className ? `fx-stage ${className}` : "fx-stage"}
        data-w={w}
        data-h={h}
        style={{ width: w, height: h }}
        {...attrs}
      >
        {children}
      </div>
    </div>
  );
}
