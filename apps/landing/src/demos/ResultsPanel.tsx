import { Icon, niceScale, sampleRamp, verdictRampPosition } from "@torvel/ui";
import { ANSWER, type Call, KPIS, type KpiResult, type ScenarioRow } from "./results-data.ts";

/**
 * The app's Results view, drawn the way apps/web/src/workspace/results draws it: the answer in
 * plain words, one evidence line, a card per KPI with each scenario's interval on the KPI's own
 * axis, and the method stated once. The numbers are a real run (results-data.ts); the axes use
 * the app's niceScale and the Better/Worse colour is the app's diverging-ramp swatch.
 */

const GOAL_TEXT = { maximize: "higher is better", minimize: "lower is better" } as const;

/** Colour of a judged side, computed at build time exactly as the app's verdictSwatch. */
const swatch = (side: "better" | "worse") => sampleRamp("diverging", verdictRampPosition(side, 1));

function markColour(row: ScenarioRow): string {
  const call = row.change?.call;
  if (call === "Better") return swatch("better");
  if (call === "Worse") return swatch("worse");
  return row.change ? "var(--text-muted)" : "var(--text-faint)";
}

function CallMark({ call }: { call: Call }) {
  const side = call === "Better" ? "better" : call === "Worse" ? "worse" : null;
  return (
    <span className="rv-call" data-side={side ?? undefined}>
      {side && <span className="rv-dot" style={{ background: swatch(side) }} />}
      {call}
    </span>
  );
}

function KpiCard({ kpi, lead = false }: { kpi: KpiResult; lead?: boolean }) {
  const ends = kpi.rows.flatMap((r) => [r.mean - r.half, r.mean + r.half]);
  const scale = niceScale(
    Math.min(...ends),
    Math.max(...ends),
    kpi.nonNegative ? 0 : Number.NEGATIVE_INFINITY,
  );
  const at = (v: number) =>
    `${(Math.min(1, Math.max(0, (v - scale.lo) / (scale.hi - scale.lo || 1))) * 100).toFixed(2)}%`;
  const last = scale.ticks.length - 1;
  const baseline = kpi.rows[0].mean;
  return (
    <div className="rv-card" data-lead={lead || undefined}>
      <div className="rv-card-head">
        <span className="rv-kpi">
          {kpi.label}
          <Icon name="info" size={12} />
        </span>
        <span className="rv-goal">{kpi.goal ? GOAL_TEXT[kpi.goal] : "no better side"}</span>
      </div>
      <div className="rv-line rv-cols">
        <span className="rv-name">Scenario</span>
        <span className="rv-ticks fx-mono">
          {scale.ticks.map((v, i) => (
            <span
              key={v}
              data-end={i === 0 ? "first" : i === last ? "last" : undefined}
              style={{ left: at(v) }}
            >
              {v.toFixed(scale.decimals)}
            </span>
          ))}
        </span>
        <span className="rv-mean">Mean</span>
        <span className="rv-change">Change</span>
      </div>
      {kpi.rows.map((r) => {
        const colour = markColour(r);
        return (
          <div key={r.name} className="rv-line rv-row">
            <span className="rv-name">{r.name}</span>
            <svg className="rv-plot" aria-hidden>
              {scale.ticks.map((v) => (
                <line key={v} x1={at(v)} x2={at(v)} y1={0} y2="100%" stroke="var(--line)" />
              ))}
              <line
                x1={at(baseline)}
                x2={at(baseline)}
                y1={0}
                y2="100%"
                stroke="var(--line-control)"
                strokeDasharray="2 2"
              />
              <g stroke={colour} strokeWidth={1.5}>
                <line x1={at(r.mean - r.half)} x2={at(r.mean + r.half)} y1="50%" y2="50%" />
                <line x1={at(r.mean - r.half)} x2={at(r.mean - r.half)} y1={3} y2={17} />
                <line x1={at(r.mean + r.half)} x2={at(r.mean + r.half)} y1={3} y2={17} />
              </g>
              <circle
                cx={at(r.mean)}
                cy="50%"
                r={3.5}
                fill={colour}
                stroke="var(--surface-1)"
                strokeWidth={1.5}
              />
            </svg>
            <span className="rv-mean fx-mono">{r.meanText}</span>
            <span className="rv-change">
              {r.change && <span className="fx-mono">{r.change.text}</span>}
              <span className="rv-call-slot">
                {r.change ? (
                  <CallMark call={r.change.call} />
                ) : (
                  <span className="rv-base">Baseline</span>
                )}
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** The whole view, or with `lead` only the answer and the objective's card (small frames). */
export function ResultsPanel({ leadOnly = false }: { leadOnly?: boolean }) {
  const [lead, ...others] = KPIS;
  return (
    <div className="rv">
      <div className="rv-head">
        <div>
          <div className="rv-title">{ANSWER.title}</div>
          <div className="rv-support">{ANSWER.support}</div>
        </div>
        <span className="rv-export">
          <Icon name="download" size={12} />
          Export
          <Icon name="chevron-down" size={12} />
        </span>
      </div>
      {lead && <KpiCard kpi={lead} lead />}
      {!leadOnly && (
        <>
          <div className="rv-other">Other KPIs</div>
          {others.map((k) => (
            <KpiCard key={k.key} kpi={k} />
          ))}
          <p className="rv-method">{ANSWER.method}</p>
        </>
      )}
    </div>
  );
}
