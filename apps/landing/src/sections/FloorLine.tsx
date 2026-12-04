import type { CSSProperties } from "react";

/**
 * The footer drawing: the sample production line in plan, drawn the way a layout drawing would
 * show it. Roller conveyors carry parts between stations, the buffer rack is full and Assembly,
 * the bottleneck, is the one lit station. Parts ride with CSS only and stop under reduced motion.
 */

const Y = 86;

/** Stations left to right: x, width, label. */
const STATIONS = [
  { x: 24, w: 96, label: "Raw stock" },
  { x: 250, w: 96, label: "Cutting" },
  { x: 476, w: 120, label: "Buffer" },
  { x: 716, w: 96, label: "Assembly", lit: true },
  { x: 930, w: 96, label: "Inspection" },
] as const;

/** The conveyor runs between stations, the last one off the right edge to shipping. */
const CONVEYORS = [
  [120, 250],
  [346, 476],
  [596, 716],
  [812, 930],
  [1026, 1120],
] as const;

const COLUMNS = [140, 420, 700, 980];

export function FloorLine() {
  return (
    <svg
      className="floor"
      viewBox="0 0 1120 150"
      preserveAspectRatio="xMinYMid slice"
      aria-hidden
      focusable="false"
    >
      {COLUMNS.map((x) => (
        <g key={x} className="floor-column">
          <circle cx={x} cy={14} r={7} />
          <line x1={x} y1={21} x2={x} y2={150} />
        </g>
      ))}
      {CONVEYORS.map(([a, b]) => (
        <g key={a} className="floor-conveyor">
          <line className="floor-rollers" x1={a} y1={Y} x2={b} y2={Y} />
          <line x1={a} y1={Y - 9} x2={b} y2={Y - 9} />
          <line x1={a} y1={Y + 9} x2={b} y2={Y + 9} />
          {[0, 0.5].map((phase) => (
            <rect
              key={phase}
              className="floor-part"
              x={a + 2}
              y={Y - 4}
              width={8}
              height={8}
              rx={1.5}
              style={
                {
                  "--d": `${b - a - 12}px`,
                  "--t": `${(b - a) * 32}ms`,
                  animationDelay: `${-phase * (b - a) * 32}ms`,
                } as CSSProperties
              }
            />
          ))}
        </g>
      ))}
      {STATIONS.map((s) => (
        <g key={s.label} className={"lit" in s ? "floor-station floor-lit" : "floor-station"}>
          <rect x={s.x} y={Y - 26} width={s.w} height={52} rx={4} />
          <text x={s.x + s.w / 2} y={Y + 48} textAnchor="middle">
            {s.label}
          </text>
        </g>
      ))}
      <g className="floor-stock">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <rect key={i} x={484 + i * 13} y={Y - 4} width={8} height={8} rx={1.5} />
        ))}
      </g>
    </svg>
  );
}
