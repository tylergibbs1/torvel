import type { Movement } from "@torvel/contracts";
import { GESTURE, SELECTION } from "../canvas/accent.ts";
import { itemPoints, network, parseRef, space } from "./edit.ts";
import { useMovement } from "./movement-store.ts";

type Pt = readonly [number, number];
type View = { readonly s: number; readonly tx: number; readonly ty: number };

/**
 * The plan's SVG marks for movement, over the canvas that paints it: the selection outline of
 * drawn items, which way each road runs, area names, and the shape being drawn.
 */
export function MovementMarks({
  movement,
  v,
  selection,
  labels,
}: {
  movement: Movement;
  v: View;
  selection: readonly string[];
  labels: boolean;
}) {
  const draft = useMovement((s) => s.draft);
  const tool = useMovement((s) => s.tool);
  const x = (p: Pt) => v.tx + p[0] * v.s;
  const y = (p: Pt) => v.ty + p[1] * v.s;
  const path = (pts: readonly Pt[], closed: boolean) =>
    pts.map((p, i) => `${i ? "L" : "M"}${x(p)} ${y(p)}`).join("") + (closed ? "Z" : "");
  const selected = selection.flatMap((id) => {
    const ref = parseRef(id);
    if (!ref) return [];
    const pts = itemPoints(movement, ref);
    const closed = ref.kind === "area" || ref.kind === "walkers";
    return pts.length ? [{ id, pts, closed, dot: pts.length === 1 || ref.kind === "signal" }] : [];
  });
  const s = space(movement);
  const roads = network(movement).roads;
  return (
    <g data-movement-marks>
      {roads.map((r) => {
        const arrows = chevrons(r.points, 30);
        return arrows.map((a, i) => (
          <path
            // biome-ignore lint/suspicious/noArrayIndexKey: chevrons are positional along the road
            key={`${r.id}:${i}`}
            className="text-faint"
            d={`M${x(a.at) - 4} ${y(a.at) - 4}L${x(a.at)} ${y(a.at)}L${x(a.at) - 4} ${y(a.at) + 4}`}
            transform={`rotate(${a.deg} ${x(a.at)} ${y(a.at)})`}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
          />
        ));
      })}
      {labels && v.s >= 8 && (
        <g className="text-muted-foreground" fontSize={11}>
          {s.areas.map((a) => {
            const c = centre(a.polygon);
            return (
              <text
                key={a.id}
                x={x(c)}
                y={y(c)}
                textAnchor="middle"
                dominantBaseline="middle"
                fill="currentColor"
              >
                {a.id}
              </text>
            );
          })}
        </g>
      )}
      {selected.map((m) =>
        m.dot ? (
          m.pts.map((p) => (
            <circle
              key={`${m.id}:${p[0]},${p[1]}`}
              cx={x(p)}
              cy={y(p)}
              r={9}
              fill="none"
              stroke={SELECTION.stroke}
              strokeWidth={1.5}
            />
          ))
        ) : (
          <path
            key={m.id}
            d={path(m.pts, m.closed)}
            fill="none"
            stroke={SELECTION.stroke}
            strokeWidth={2}
          />
        ),
      )}
      {tool && draft.kind === "polyline" && (
        <>
          <path
            d={path(draft.cursor ? [...draft.points, draft.cursor] : draft.points, false)}
            fill="none"
            stroke={GESTURE.stroke}
            strokeWidth={tool === "road" ? Math.max(2, 3.5 * v.s) : 2}
            strokeOpacity={tool === "road" ? 0.35 : 1}
            strokeLinejoin="round"
          />
          {draft.points.map((p) => (
            <circle key={`${p[0]},${p[1]}`} cx={x(p)} cy={y(p)} r={3} fill={GESTURE.stroke} />
          ))}
        </>
      )}
      {tool &&
        draft.kind === "drag" &&
        (tool === "counter" ? (
          <line
            x1={x(draft.from)}
            y1={y(draft.from)}
            x2={x(draft.to)}
            y2={y(draft.to)}
            stroke={GESTURE.stroke}
            strokeWidth={2}
            strokeDasharray="4 3"
          />
        ) : (
          <rect
            x={Math.min(x(draft.from), x(draft.to))}
            y={Math.min(y(draft.from), y(draft.to))}
            width={Math.abs(x(draft.to) - x(draft.from))}
            height={Math.abs(y(draft.to) - y(draft.from))}
            fill={GESTURE.fill}
            stroke={GESTURE.stroke}
            strokeDasharray="4 3"
          />
        ))}
    </g>
  );
}

const centre = (poly: readonly Pt[]): Pt => [
  poly.reduce((a, p) => a + p[0], 0) / poly.length,
  poly.reduce((a, p) => a + p[1], 0) / poly.length,
];

/** Direction marks every `every` metres along a polyline (at least one per piece). */
function chevrons(points: readonly Pt[], every: number): { at: Pt; deg: number }[] {
  const out: { at: Pt; deg: number }[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Pt;
    const b = points[i] as Pt;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.floor(len / every));
    const deg = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    for (let k = 0; k < n; k++) {
      const f = (k + 0.5) / n;
      out.push({ at: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], deg });
    }
  }
  return out;
}
