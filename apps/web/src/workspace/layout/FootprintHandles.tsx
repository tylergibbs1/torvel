import type { PointerEvent } from "react";
import type { Footprint } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { SELECTION } from "../canvas/accent.ts";
import { GESTURE_KEY_VARS } from "../canvas/gesture-keys.ts";
import { ADORNMENT } from "../canvas/screen-space.ts";
import type { PlanView } from "../three/framing.ts";
import { handlesFor, type ResizeHandle } from "./handles.ts";

const PULL: Readonly<Record<ResizeHandle, readonly [number, number]>> = {
  nw: [-1, -1],
  ne: [1, -1],
  se: [1, 1],
  sw: [-1, 1],
  n: [0, -1],
  e: [1, 0],
  s: [0, 1],
  w: [-1, 0],
};

/** The resize cursor for a handle, turned with the footprint by quarter turns. */
function cursorFor(h: ResizeHandle, rotation: number): string {
  const turned = Math.abs(Math.round(rotation / 90)) % 2 === 1;
  const base =
    h === "n" || h === "s"
      ? "ns"
      : h === "e" || h === "w"
        ? "ew"
        : h === "nw" || h === "se"
          ? "nwse"
          : "nesw";
  const swap: Record<string, string> = { ns: "ew", ew: "ns", nwse: "nesw", nesw: "nwse" };
  return `${turned ? swap[base] : base}-resize`;
}

/**
 * The selected footprint's outline, resize handles and rotation knob, in screen pixels at every
 * zoom (sizes from `ADORNMENT`). Drawn in the footprint's own turned frame.
 */
export function FootprintHandles({
  fp,
  v,
  onResize,
  onRotate,
}: {
  fp: Footprint;
  v: PlanView;
  onResize(handle: ResizeHandle, e: PointerEvent<SVGElement>): void;
  onRotate(e: PointerEvent<SVGElement>): void;
}) {
  const cx = v.tx + fp.x * v.s;
  const cy = v.ty + fp.y * v.s;
  const pad = ADORNMENT.outlinePad;
  const hw = (fp.w * v.s) / 2 + pad;
  const hd = (fp.d * v.s) / 2 + pad;
  const size = ADORNMENT.handle;
  const knobY = cy - hd - ADORNMENT.rotateGap;
  return (
    <g transform={`rotate(${fp.rotation} ${cx} ${cy})`} data-handle="layout:handles">
      <rect
        x={cx - hw}
        y={cy - hd}
        width={hw * 2}
        height={hd * 2}
        rx={3}
        fill="none"
        stroke={SELECTION.stroke}
        strokeWidth={1.5}
        className="pointer-events-none"
      />
      <line x1={cx} y1={cy - hd} x2={cx} y2={knobY} stroke={SELECTION.stroke} strokeWidth={1} />
      {handlesFor(fp, v.s).map((h) => {
        const [px, py] = PULL[h];
        return (
          <rect
            key={h}
            data-handle={`layout:handle:${h}`}
            x={cx + px * hw - size / 2}
            y={cy + py * hd - size / 2}
            width={size}
            height={size}
            rx={ADORNMENT.handleRadius}
            fill="var(--surface-1)"
            stroke={SELECTION.stroke}
            strokeWidth={1}
            style={{ cursor: cursorFor(h, fp.rotation) }}
            onPointerDown={(e) => onResize(h, e)}
          >
            <title>{t("layout.resizeHandle")}</title>
          </rect>
        );
      })}
      <circle
        data-handle="layout:handle:rotate"
        cx={cx}
        cy={knobY}
        r={size / 2}
        fill="var(--surface-1)"
        stroke={SELECTION.stroke}
        strokeWidth={1}
        style={{ cursor: "grab" }}
        onPointerDown={onRotate}
      >
        <title>{t("layout.rotateHandle", GESTURE_KEY_VARS)}</title>
      </circle>
    </g>
  );
}
