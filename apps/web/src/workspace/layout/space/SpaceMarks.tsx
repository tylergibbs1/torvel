import type { SpaceMarkup } from "@torvel/contracts";
import { beltOutline } from "../../../data/belt-geometry.ts";
import { GESTURE, SELECTION } from "../../canvas/accent.ts";
import { beltEnds } from "./belt-draw.ts";
import { parseSpaceRef, type SpaceRef } from "./edit.ts";
import { segmentsOn } from "./hit.ts";
import { useSpace } from "./space-store.ts";

type Pt = readonly [number, number];
type View = { readonly s: number; readonly tx: number; readonly ty: number };

/**
 * The plan's SVG marks for space markup on the level shown: which way one-way aisles run,
 * area names, the selection's outline, the shape being drawn and the two points measured on a
 * floor plan.
 */
export function SpaceMarks({
  space,
  v,
  labels,
  selection,
}: {
  space: SpaceMarkup;
  v: View;
  labels: boolean;
  selection: readonly string[];
}) {
  const draft = useSpace((s) => s.draft);
  const tool = useSpace((s) => s.tool);
  const level = useSpace((s) => s.level);
  const measured = useSpace((s) => s.measured);
  const x = (p: Pt) => v.tx + p[0] * v.s;
  const y = (p: Pt) => v.ty + p[1] * v.s;
  const path = (pts: readonly Pt[]) =>
    pts.map((p, i) => `${i ? "L" : "M"}${x(p)} ${y(p)}`).join("");
  const drawn = segmentsOn(space, level);
  const wide = tool === "aisle" || tool === "oneWay" || tool === "belt";
  const cursor = draft.kind === "polyline" ? draft.cursor : null;
  // With the belt tool in hand, every belt end a new belt can join: a ring, filled under the
  // pointer when a corner would snap to it.
  const ends = tool === "belt" ? beltEnds(space, level) : [];
  const oneWay = drawn.filter((s) => s.oneWay);
  const outlines = selection.flatMap((id) => {
    const belt = space.belts.find((b) => b.id === id && (b.level ?? null) === level);
    if (belt) return [{ id, pts: beltOutline(belt).map((p): Pt => [p.x, p.y]), closed: true }];
    const ref = parseSpaceRef(id);
    if (!ref) return [];
    const o = outlineOf(space, drawn, level, ref);
    return o ? [{ id, ...o }] : [];
  });
  return (
    <g data-space-marks>
      {oneWay.flatMap((s) =>
        chevrons(s.points, 8).map((a, i) => (
          <path
            // biome-ignore lint/suspicious/noArrayIndexKey: chevrons are positional along the aisle
            key={`${s.network}/${s.id}:${i}`}
            className="text-muted-foreground"
            d={`M${x(a.at) - 4} ${y(a.at) - 4}L${x(a.at)} ${y(a.at)}L${x(a.at) - 4} ${y(a.at) + 4}`}
            transform={`rotate(${a.deg} ${x(a.at)} ${y(a.at)})`}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
          />
        )),
      )}
      {labels && v.s >= 8 && (
        <g className="text-muted-foreground" fontSize={11}>
          {space.areas
            .filter((a) => (a.level ?? null) === level)
            .map((a) => {
              const c = centre(a.polygon.map((p): Pt => [p.x, p.y]));
              return (
                <text
                  key={a.id}
                  x={x(c)}
                  y={y(c)}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill="currentColor"
                >
                  {a.name}
                </text>
              );
            })}
        </g>
      )}
      {outlines.map((o) => (
        <path
          key={o.id}
          d={path(o.pts) + (o.closed ? "Z" : "")}
          fill="none"
          stroke={SELECTION.stroke}
          strokeWidth={2}
        />
      ))}
      {tool && draft.kind === "polyline" && (
        <>
          <path
            d={path(draft.cursor ? [...draft.points, draft.cursor] : draft.points)}
            fill="none"
            stroke={GESTURE.stroke}
            strokeWidth={wide ? Math.max(2, (tool === "belt" ? 0.6 : 1.2) * v.s) : 2}
            strokeOpacity={wide ? 0.35 : 1}
            strokeDasharray={tool === "scale" ? "4 3" : undefined}
            strokeLinejoin="round"
          />
          {draft.points.map((p) => (
            <circle key={`${p[0]},${p[1]}`} cx={x(p)} cy={y(p)} r={3} fill={GESTURE.stroke} />
          ))}
        </>
      )}
      {ends.map((e) => {
        const on = cursor != null && cursor[0] === e.at[0] && cursor[1] === e.at[1];
        return (
          <circle
            key={`${e.id}:${e.end}`}
            data-belt-end={e.end}
            cx={x(e.at)}
            cy={y(e.at)}
            r={on ? 6 : 5}
            fill={on ? GESTURE.stroke : "none"}
            stroke={GESTURE.stroke}
            strokeWidth={1.5}
          />
        );
      })}
      {tool && draft.kind === "drag" && (
        <rect
          x={Math.min(x(draft.from), x(draft.to))}
          y={Math.min(y(draft.from), y(draft.to))}
          width={Math.abs(x(draft.to) - x(draft.from))}
          height={Math.abs(y(draft.to) - y(draft.from))}
          fill={GESTURE.fill}
          stroke={GESTURE.stroke}
          strokeDasharray="4 3"
        />
      )}
      {measured && (
        <>
          <path
            d={path([measured.from, measured.to])}
            stroke={GESTURE.stroke}
            strokeWidth={2}
            strokeDasharray="4 3"
          />
          {[measured.from, measured.to].map((p) => (
            <circle key={`${p[0]},${p[1]}`} cx={x(p)} cy={y(p)} r={4} fill={GESTURE.stroke} />
          ))}
        </>
      )}
    </g>
  );
}

/** The outline Layout draws around a selected aisle, lift, wall or area on the level shown. */
function outlineOf(
  space: SpaceMarkup,
  drawn: ReturnType<typeof segmentsOn>,
  level: string | null,
  ref: SpaceRef,
): { pts: readonly Pt[]; closed: boolean } | null {
  if (ref.kind === "area") {
    const a = space.areas.find((x) => x.id === ref.id && (x.level ?? null) === level);
    return a ? { pts: a.polygon.map((p): Pt => [p.x, p.y]), closed: true } : null;
  }
  if (ref.kind !== "segment") {
    const w = space.walls.find((x) => x.id === ref.id && (x.level ?? null) === level);
    return w ? { pts: w.points.map((p): Pt => [p.x, p.y]), closed: false } : null;
  }
  const { network, id } = ref;
  const s = drawn.find((x) => x.network === network && x.id === id);
  if (!s) return null;
  if (s.kind !== "lift") return { pts: s.points, closed: false };
  // A lift: the square of its shaft, around its foot.
  const [fx, fy] = s.points[0] as Pt;
  const h = 0.9;
  const square: Pt[] = [
    [fx - h, fy - h],
    [fx + h, fy - h],
    [fx + h, fy + h],
    [fx - h, fy + h],
  ];
  return { pts: square, closed: true };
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
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const n = Math.max(1, Math.floor(Math.sqrt(dx * dx + dy * dy) / every));
    const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
    for (let k = 0; k < n; k++) {
      const f = (k + 0.5) / n;
      out.push({ at: [a[0] + dx * f, a[1] + dy * f], deg });
    }
  }
  return out;
}
