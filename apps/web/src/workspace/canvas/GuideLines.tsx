import type { XY } from "../../data/types.ts";
import { GESTURE } from "./accent.ts";
import type { Guide } from "./align-guides.ts";
import { ADORNMENT } from "./screen-space.ts";

/**
 * Alignment guides as SVG, in screen space: 1px accent lines with small crosses at the matched
 * edges and centres. Accent, not red (red is the "down" state). `toScreen` maps the canvas's
 * units (flowchart px, floor metres) to the SVG's pixels.
 */
export function GuideLines({
  guides,
  toScreen,
}: {
  guides: readonly Guide[];
  toScreen: (p: XY) => XY;
}) {
  const c = ADORNMENT.guideCross;
  return (
    <g
      stroke={GESTURE.stroke}
      strokeWidth={1}
      shapeRendering="crispEdges"
      className="pointer-events-none"
    >
      {guides.map((g) => {
        const a = toScreen(g.axis === "x" ? { x: g.at, y: g.from } : { x: g.from, y: g.at });
        const b = toScreen(g.axis === "x" ? { x: g.at, y: g.to } : { x: g.to, y: g.at });
        return (
          <g key={`${g.axis}:${g.at}`}>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
            {g.points.map((p) => {
              const s = toScreen(p);
              return (
                <path
                  key={`${p.x}:${p.y}`}
                  d={`M ${s.x - c} ${s.y - c} L ${s.x + c} ${s.y + c} M ${s.x + c} ${s.y - c} L ${s.x - c} ${s.y + c}`}
                />
              );
            })}
          </g>
        );
      })}
    </g>
  );
}
