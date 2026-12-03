import {
  BLOCK_STATES,
  cx,
  IconButton,
  Separator,
  STATE_TOKEN,
  Tooltip,
  useToast,
} from "@unbuilt/ui";
import { Maximize, Minus, Plus } from "lucide-react";
import {
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type WheelEvent,
} from "react";
import {
  connectionRoute,
  entityFloorPosition,
  pathPoints,
  pointAlong,
  polylineLength,
  travelSeconds,
} from "../../data/geometry.ts";
import {
  BLOCK_LABEL,
  type BlockState,
  type EntityPlacement,
  type FloorLayout,
  type ModelDocument,
  type XY,
} from "../../data/types.ts";
import { fmt, formatDuration } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { mixPoint, onDraw, placeToken } from "../../state/frame-bus.ts";
import { useDoc, useModelStore } from "../../state/model-store.ts";
import { useBlockLive } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import {
  type Box,
  estimateWidth,
  LABEL_FONT,
  type LabelRequest,
  type Obstacle,
  placeLabels,
} from "./labels.ts";

interface View {
  /** Pixels per metre. */
  s: number;
  tx: number;
  ty: number;
}

const STATE_VAR = Object.fromEntries(
  BLOCK_STATES.map((s) => [s, `var(--${STATE_TOKEN[s]})`]),
) as Record<BlockState, string>;

function fitFloor(layout: FloorLayout, w: number, h: number): View {
  const pad = 48;
  const s = Math.max(4, Math.min((w - pad * 2) / layout.width, (h - pad * 2) / layout.depth));
  return { s, tx: (w - layout.width * s) / 2, ty: (h - layout.depth * s) / 2 };
}

/** Travel-time preview for every path-bound connection touching `id`. */
function boundTravel(doc: ModelDocument, id: string) {
  return doc.connections
    .filter((c) => c.path && (c.from === id || c.to === id))
    .map((c) => {
      const p = doc.layout.paths.find((x) => x.id === c.path);
      return {
        id: c.id,
        name: p?.name ?? "path",
        length: p ? polylineLength(pathPoints(doc.layout, p)) : 0,
        seconds: travelSeconds(doc.layout, c),
      };
    });
}

export function LayoutView() {
  const doc = useDoc();
  const store = useModelStore();
  const selection = useUi((s) => s.selection);
  const toast = useToast();
  const host = useRef<HTMLDivElement>(null);
  const entitiesRef = useRef<SVGGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View | null>(null);
  const drag = useRef<
    | { kind: "pan"; x: number; y: number; view: View }
    | { kind: "move"; id: string; dx: number; dy: number; before: ReturnType<typeof boundTravel> }
    | null
  >(null);
  const [moving, setMoving] = useState<{
    id: string;
    before: ReturnType<typeof boundTravel>;
  } | null>(null);
  const layout = doc.layout;

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setSize({ w: width, h: height });
      setView((v) => v ?? (width > 0 ? fitFloor(layout, width, height) : null));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [layout]);

  const v = view ?? { s: 20, tx: 0, ty: 0 };
  const sx = useCallback((x: number) => v.tx + x * v.s, [v]);
  const sy = useCallback((y: number) => v.ty + y * v.s, [v]);
  const toWorld = (cx: number, cy: number): XY => ({ x: (cx - v.tx) / v.s, y: (cy - v.ty) / v.s });

  // Entities are drawn imperatively from the frame bus, once per animation frame.
  const conns = useMemo(() => new Map(doc.connections.map((c) => [c.id, c])), [doc.connections]);
  useEffect(
    () =>
      onDraw(({ tokens }) => {
        const g = entitiesRef.current;
        if (!g) return;
        while (g.childElementCount < tokens.length)
          g.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "circle"));
        while (g.childElementCount > tokens.length) g.lastChild?.remove();
        const r = Math.max(2.5, Math.min(5, v.s * 0.18)).toFixed(1);
        const place = (p: EntityPlacement) => entityFloorPosition(layout, conns, p);
        tokens.forEach((tok, i) => {
          const p = placeToken(tok, place, mixPoint);
          const el = g.children[i] as SVGCircleElement;
          el.setAttribute("cx", (v.tx + p.x * v.s).toFixed(1));
          el.setAttribute("cy", (v.ty + p.y * v.s).toFixed(1));
          el.setAttribute("r", r);
          el.setAttribute("fill", tok.entity.rework ? "var(--state-blocked)" : "var(--text)");
        });
      }),
    [conns, layout, v],
  );

  function onWheel(e: WheelEvent) {
    const rect = host.current?.getBoundingClientRect();
    if (!rect) return;
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const k = Math.exp(-e.deltaY * 0.0015);
    setView((cur) => {
      const c = cur ?? v;
      const s = Math.max(4, Math.min(160, c.s * k));
      const f = s / c.s;
      return { s, tx: px - (px - c.tx) * f, ty: py - (py - c.ty) * f };
    });
  }

  function onPointerDown(e: PointerEvent<SVGSVGElement>) {
    const target = (e.target as Element).closest("[data-object]");
    const rect = host.current?.getBoundingClientRect();
    if (!rect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (target && e.button === 0) {
      const id = target.getAttribute("data-object") ?? "";
      const fp = layout.footprints[id];
      const ui = useUi.getState();
      if (e.shiftKey || e.metaKey) ui.toggleSelected(id);
      else if (!ui.selection.includes(id)) ui.select([id]);
      if (fp) {
        const w = toWorld(e.clientX - rect.left, e.clientY - rect.top);
        const before = boundTravel(doc, id);
        drag.current = { kind: "move", id, dx: w.x - fp.x, dy: w.y - fp.y, before };
        store.getState().beginGesture();
        setMoving({ id, before });
      }
    } else {
      if (e.button === 0 && !e.shiftKey) useUi.getState().select([]);
      drag.current = { kind: "pan", x: e.clientX, y: e.clientY, view: v };
    }
  }

  function onPointerMove(e: PointerEvent<SVGSVGElement>) {
    const d = drag.current;
    const rect = host.current?.getBoundingClientRect();
    if (!d || !rect) return;
    if (d.kind === "pan") {
      setView({ ...d.view, tx: d.view.tx + e.clientX - d.x, ty: d.view.ty + e.clientY - d.y });
    } else {
      const w = toWorld(e.clientX - rect.left, e.clientY - rect.top);
      const snap = (n: number) => (e.altKey ? n : Math.round(n * 2) / 2);
      store.getState().moveFootprintTransient(d.id, { x: snap(w.x - d.dx), y: snap(w.y - d.dy) });
    }
  }

  function onPointerUp() {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === "move") {
      const name = doc.blocks[d.id]?.name ?? d.id;
      store.getState().endGesture(`${name}: ${t("props.position")}`);
      const after = boundTravel(store.getState().history.present, d.id);
      const changed = after.filter(
        (a) =>
          Math.abs(a.seconds - (d.before.find((b) => b.id === a.id)?.seconds ?? a.seconds)) > 0.05,
      );
      if (changed[0]) {
        const b = d.before.find((x) => x.id === changed[0]?.id);
        toast({
          title: t("layout.travelChanged", { name: changed[0].name }),
          description: t("layout.travelChangedDetail", {
            before: formatDuration(b?.seconds ?? 0),
            after: formatDuration(changed[0].seconds),
          }),
        });
      }
      setMoving(null);
    }
  }

  const grid = useMemo(() => {
    const lines: { x1: number; y1: number; x2: number; y2: number; major: boolean }[] = [];
    for (let x = 0; x <= layout.width; x++)
      lines.push({ x1: x, y1: 0, x2: x, y2: layout.depth, major: x % 5 === 0 });
    for (let y = 0; y <= layout.depth; y++)
      lines.push({ x1: 0, y1: y, x2: layout.width, y2: y, major: y % 5 === 0 });
    return lines;
  }, [layout.width, layout.depth]);

  const selected = new Set(selection);
  const movingNow = moving ? boundTravel(doc, moving.id) : [];
  const scaleBar = [1, 2, 5, 10, 20].find((m) => m * v.s >= 60) ?? 20;

  return (
    <div ref={host} className="absolute inset-0 overflow-hidden bg-bg select-none">
      {view && size.w > 0 && (
        <svg
          role="application"
          aria-label={t("layout.label")}
          data-handle="layout:floor"
          width={size.w}
          height={size.h}
          onWheel={onWheel}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          className={cx(
            "block touch-none",
            drag.current?.kind === "pan" ? "cursor-grabbing" : "cursor-default",
          )}
        >
          <rect
            x={sx(0)}
            y={sy(0)}
            width={layout.width * v.s}
            height={layout.depth * v.s}
            fill="var(--surface-1)"
          />
          {grid.map((l) => (
            <line
              key={`${l.x1},${l.y1},${l.x2},${l.y2}`}
              x1={sx(l.x1)}
              y1={sy(l.y1)}
              x2={sx(l.x2)}
              y2={sy(l.y2)}
              stroke={l.major ? "var(--grid-major)" : "var(--grid-minor)"}
              strokeWidth={1}
              shapeRendering="crispEdges"
            />
          ))}
          <rect
            x={sx(0)}
            y={sy(0)}
            width={layout.width * v.s}
            height={layout.depth * v.s}
            fill="none"
            stroke="var(--line-strong)"
            shapeRendering="crispEdges"
          />

          {layout.areas.map((a) => (
            <g key={a.id}>
              <rect
                x={sx(a.x)}
                y={sy(a.y)}
                width={a.w * v.s}
                height={a.d * v.s}
                rx={3}
                fill="var(--hover)"
                stroke="var(--line-strong)"
                strokeDasharray="4 4"
              />
            </g>
          ))}

          {doc.connections
            .filter((c) => !c.path)
            .map((c) => {
              const pts = connectionRoute(layout, c);
              return (
                <polyline
                  key={c.id}
                  points={pts.map((p) => `${sx(p.x)},${sy(p.y)}`).join(" ")}
                  fill="none"
                  stroke="var(--text-faint)"
                  strokeOpacity={0.45}
                  strokeDasharray="2 4"
                />
              );
            })}

          {layout.paths.map((p) => {
            const pts = pathPoints(layout, p);
            const d = pts.map((q) => `${sx(q.x)},${sy(q.y)}`).join(" ");
            const isConveyor = p.via.length === 0;
            return (
              <g key={p.id}>
                <polyline
                  points={d}
                  fill="none"
                  stroke="var(--line-strong)"
                  strokeWidth={isConveyor ? Math.max(6, v.s * 0.8) : 2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                <polyline
                  points={d}
                  fill="none"
                  stroke="var(--text-faint)"
                  strokeWidth={1}
                  strokeDasharray={isConveyor ? "1 5" : "6 4"}
                />
              </g>
            );
          })}

          {doc.order.map((id) => {
            const fp = layout.footprints[id];
            const b = doc.blocks[id];
            if (!fp || !b) return null;
            const isSel = selected.has(id);
            const x = sx(fp.x - fp.w / 2);
            const y = sy(fp.y - fp.d / 2);
            const w = fp.w * v.s;
            const h = fp.d * v.s;
            return (
              <g key={id} data-object={id} className="cursor-move">
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx={3}
                  fill="var(--surface-3)"
                  stroke={isSel ? "var(--brand)" : "var(--line-strong)"}
                  strokeWidth={isSel ? 1.5 : 1}
                />
                {b.kind === "resourcePool" && (
                  <rect
                    x={x + 3}
                    y={y + 3}
                    width={w - 6}
                    height={h - 6}
                    rx={2}
                    fill="none"
                    stroke="var(--line)"
                    strokeDasharray="2 3"
                  />
                )}
                <FootprintStatus id={id} x={x + w - 7} y={y + 7} />
                {w >= estimateWidth(BLOCK_LABEL[b.kind]) + 8 && h >= 18 && (
                  <text
                    x={x + w / 2}
                    y={y + h / 2 + 4}
                    textAnchor="middle"
                    fontSize={LABEL_FONT}
                    fill="var(--text-faint)"
                    className="pointer-events-none"
                  >
                    {BLOCK_LABEL[b.kind]}
                  </text>
                )}
              </g>
            );
          })}

          <g
            ref={entitiesRef}
            stroke="var(--surface-1)"
            strokeWidth={1}
            className="pointer-events-none"
          />

          <FloorLabels doc={doc} v={v} selected={selected} />

          {/* Edge rulers with metre labels every 5 m, pinned to the viewport. */}
          <rect x={0} y={0} width={size.w} height={18} fill="var(--bg)" opacity={0.85} />
          <rect x={0} y={0} width={28} height={size.h} fill="var(--bg)" opacity={0.85} />
          {grid
            .filter((l) => l.major && l.y1 === 0 && l.x1 === l.x2)
            .map((l) => (
              <text
                key={`rx${l.x1}`}
                x={sx(l.x1)}
                y={13}
                textAnchor="middle"
                fontSize={LABEL_FONT}
                fill="var(--text-faint)"
                className="font-mono"
              >
                {l.x1}
              </text>
            ))}
          {grid
            .filter((l) => l.major && l.x1 === 0 && l.y1 === l.y2)
            .map((l) => (
              <text
                key={`ry${l.y1}`}
                x={22}
                y={sy(l.y1) + 4}
                textAnchor="end"
                fontSize={LABEL_FONT}
                fill="var(--text-faint)"
                className="font-mono"
              >
                {l.y1}
              </text>
            ))}
          <text x={6} y={13} fontSize={LABEL_FONT} fill="var(--text-faint)" className="font-mono">
            m
          </text>
        </svg>
      )}

      <div className="absolute bottom-3 left-10 flex items-center gap-3">
        <div className="flex items-center gap-0.5 rounded-panel bg-surface-2 p-0.5 edge-out-strong">
          <IconButton
            size="sm"
            label={t("layout.zoomOut")}
            data-handle="layout:zoom-out"
            icon={<Minus />}
            onClick={() => setView((c) => c && zoomAt(c, 1 / 1.25, size))}
          />
          <span className="w-14 text-center font-mono text-11 text-muted-foreground tnum">
            {t("layout.scale", { n: fmt(v.s, 0) })}
          </span>
          <IconButton
            size="sm"
            label={t("layout.zoomIn")}
            data-handle="layout:zoom-in"
            icon={<Plus />}
            onClick={() => setView((c) => c && zoomAt(c, 1.25, size))}
          />
          <Separator orientation="vertical" className="mx-0.5 h-4 data-vertical:self-center" />
          <Tooltip content={t("layout.fit")}>
            <IconButton
              size="sm"
              label={t("layout.fit")}
              data-handle="layout:fit"
              icon={<Maximize />}
              onClick={() => setView(fitFloor(layout, size.w, size.h))}
            />
          </Tooltip>
        </div>
        <div
          className="flex flex-col items-start gap-0.5"
          role="img"
          aria-label={t("layout.scaleBar", { n: scaleBar })}
        >
          <span className="font-mono text-11 text-faint">
            {t("layout.metres", { n: scaleBar })}
          </span>
          <span
            className="block h-1 border-x border-b border-muted-foreground"
            style={{ width: scaleBar * v.s }}
          />
        </div>
      </div>

      <Legend />

      {moving && movingNow.length > 0 && (
        <div
          className="pointer-events-none absolute top-6 left-1/2 flex -translate-x-1/2 flex-col gap-0.5 rounded-panel bg-surface-2 px-3 py-2 text-12 shadow-float"
          role="status"
        >
          {movingNow.map((m) => {
            const b = moving.before.find((x) => x.id === m.id);
            return (
              <span key={m.id} className="font-mono text-11 tnum">
                <span className="text-muted-foreground">{m.name}</span> {fmt(b?.length ?? 0, 1)} →{" "}
                <span className="text-brand-text">
                  {t("layout.metres", { n: fmt(m.length, 1) })}
                </span>
                <span className="text-faint">{t("layout.travel")}</span>
                {formatDuration(b?.seconds ?? 0)} →{" "}
                <span className="text-brand-text">{formatDuration(m.seconds)}</span>
              </span>
            );
          })}
          <span className="text-11 text-faint">{t("layout.movingNote")}</span>
        </div>
      )}
    </div>
  );
}

/**
 * Every name on the floor in one layer above blocks, paths and entities, so nothing paints over
 * a label: blocks are named outside their footprint, paths at their midpoint, areas in their corner.
 */
function FloorLabels({
  doc,
  v,
  selected,
}: {
  doc: ModelDocument;
  v: View;
  selected: ReadonlySet<string>;
}) {
  const layout = doc.layout;
  const sx = (x: number) => v.tx + x * v.s;
  const sy = (y: number) => v.ty + y * v.s;

  const areas = layout.areas.map((a) => ({
    id: a.id,
    text: a.name,
    box: { x: sx(a.x) + 6, y: sy(a.y) + 3, w: estimateWidth(a.name), h: 14 } satisfies Box,
  }));
  const footprints: Obstacle[] = doc.order.flatMap((id) => {
    const fp = layout.footprints[id];
    if (!fp || !doc.blocks[id]) return [];
    const box = {
      x: sx(fp.x - fp.w / 2),
      y: sy(fp.y - fp.d / 2),
      w: fp.w * v.s,
      h: fp.d * v.s,
    };
    return [{ id, box }];
  });
  const requests: LabelRequest[] = [
    ...footprints.map((f) => ({ id: f.id, text: doc.blocks[f.id]?.name ?? f.id, anchor: f.box })),
    ...layout.paths.map((p) => {
      const pts = pathPoints(layout, p);
      const mid = pointAlong(pts, 0.5);
      const thick = p.via.length === 0 ? Math.max(6, v.s * 0.8) : 2;
      return {
        id: `path:${p.id}`,
        text: `${p.name} · ${fmt(polylineLength(pts), 1)} m`,
        anchor: { x: sx(mid.x) - 12, y: sy(mid.y) - thick / 2, w: 24, h: thick },
      };
    }),
  ];
  const placed = placeLabels(
    requests,
    footprints,
    areas.map((a) => a.box),
  );
  const halo = {
    stroke: "var(--surface-1)",
    strokeWidth: 3,
    strokeLinejoin: "round" as const,
    paintOrder: "stroke",
  };

  return (
    <g className="pointer-events-none" data-handle="layout:labels">
      {areas.map((a) => (
        <text
          key={a.id}
          x={a.box.x}
          y={a.box.y + 11}
          fontSize={LABEL_FONT}
          fill="var(--text-muted)"
          {...halo}
        >
          {a.text}
        </text>
      ))}
      {placed.map((l) => {
        const isPath = l.id.startsWith("path:");
        return (
          <g key={l.id} data-handle={`layout:label:${l.id}`}>
            {l.leader && (
              <line
                x1={l.leader.x1}
                y1={l.leader.y1}
                x2={l.leader.x2}
                y2={l.leader.y2}
                stroke="var(--line-strong)"
              />
            )}
            <text
              x={l.box.x + l.box.w / 2}
              y={l.box.y + 11}
              textAnchor="middle"
              fontSize={LABEL_FONT}
              fontWeight={isPath ? 400 : 500}
              fill={
                selected.has(l.id)
                  ? "var(--brand-text)"
                  : isPath
                    ? "var(--text-muted)"
                    : "var(--text)"
              }
              className={isPath ? "font-mono" : undefined}
              {...halo}
            >
              {l.text}
            </text>
          </g>
        );
      })}
    </g>
  );
}

/** A footprint's live state dot; the only part of the floor that re-renders during a run. */
function FootprintStatus({ id, x, y }: { id: string; x: number; y: number }) {
  const state = useBlockLive(id, (b) => b.state);
  return state ? <circle cx={x} cy={y} r={3} fill={STATE_VAR[state]} /> : null;
}

function zoomAt(c: View, k: number, size: { w: number; h: number }): View {
  const s = Math.max(4, Math.min(160, c.s * k));
  const f = s / c.s;
  const px = size.w / 2;
  const py = size.h / 2;
  return { s, tx: px - (px - c.tx) * f, ty: py - (py - c.ty) * f };
}

function Legend() {
  const items: BlockState[] = ["busy", "blocked", "starved", "down", "idle"];
  return (
    <div className="absolute top-7 right-3 flex items-center gap-3 rounded-control bg-surface-2/90 px-2.5 py-1 text-11 text-muted-foreground edge-out">
      {items.map((s) => (
        <span key={s} className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full" style={{ background: STATE_VAR[s] }} />
          {t(`state.${s}`)}
        </span>
      ))}
    </div>
  );
}
