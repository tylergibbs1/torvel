import type { XY } from "../../data/types.ts";
import { fmt } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { GESTURE } from "../canvas/accent.ts";
import type { Clearance } from "../canvas/clearances.ts";
import { ADORNMENT } from "../canvas/screen-space.ts";
import { LABEL_FONT } from "./labels.ts";

/** Below this on-screen length a clearance is drawn without its value (it would cover the line). */
const MIN_LABELLED_PX = 28;

/**
 * Clearance dimensions on the plan: a line with end ticks from the selection's edge to what it
 * faces, and the gap in metres at its middle (Pascal editor's placement dimension guides, MIT).
 * While a drag is live they take the gesture colour; for a resting selection they stay neutral.
 */
export function ClearanceLines({
  items,
  live,
  toScreen,
}: {
  items: readonly Clearance[];
  live: boolean;
  toScreen: (p: XY) => XY;
}) {
  const tick = ADORNMENT.guideCross * 2;
  const stroke = live ? GESTURE.stroke : "var(--text-muted)";
  return (
    <g className="pointer-events-none" data-handle="layout:clearances">
      <title>{t("layout.clearance")}</title>
      {items.map((c) => {
        const a = toScreen(c.from);
        const b = toScreen(c.end);
        const horizontal = c.side === "left" || c.side === "right";
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        const tickAt = (p: XY) =>
          horizontal
            ? `M ${p.x} ${p.y - tick} L ${p.x} ${p.y + tick}`
            : `M ${p.x - tick} ${p.y} L ${p.x + tick} ${p.y}`;
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        return (
          <g key={c.side} data-clearance={c.side}>
            <path
              d={`M ${a.x} ${a.y} L ${b.x} ${b.y} ${tickAt(a)} ${tickAt(b)}`}
              stroke={stroke}
              strokeWidth={1}
              strokeDasharray={c.to === null ? "3 3" : undefined}
              strokeOpacity={c.to === null ? 0.6 : 1}
              shapeRendering="crispEdges"
              fill="none"
            />
            {length >= MIN_LABELLED_PX && (
              <text
                x={mid.x}
                y={horizontal ? mid.y - 4 : mid.y + 4}
                textAnchor={horizontal ? "middle" : "start"}
                dx={horizontal ? 0 : 5}
                fontSize={LABEL_FONT}
                fill="var(--text)"
                stroke="var(--bg)"
                strokeWidth={3}
                strokeLinejoin="round"
                paintOrder="stroke"
                className="font-mono tnum"
              >
                {t("layout.metres", { n: fmt(c.gap, 1) })}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}
