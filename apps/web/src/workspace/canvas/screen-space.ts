/**
 * Screen-space sizes for everything a canvas draws on top of the model: selection rings, ports,
 * handles, guides and snap distances. They are given in screen pixels and stay that size at
 * every zoom (Excalidraw's rule), so a port never shrinks to a speck when zoomed out.
 *
 * `ScreenPx` and `Zoom` are branded so a canvas length cannot be passed where a screen length is
 * meant, and a zoom of 0 cannot reach a division.
 */
export type ScreenPx = number & { readonly __unit: "screen-px" };
export type Zoom = number & { readonly __unit: "zoom" };

/** Parses a zoom factor at the boundary (React Flow's viewport, the plan's px per metre). */
export function asZoom(n: number): Zoom {
  if (!Number.isFinite(n) || n <= 0) throw new RangeError(`zoom must be positive, got ${n}`);
  return n as Zoom;
}

const px = (n: number) => n as ScreenPx;

/** Every canvas adornment size, in screen pixels. */
export const ADORNMENT = {
  /** Selected block outline. */
  ring: px(1),
  /** Soft accent halo outside the outline. */
  halo: px(3),
  /** Flowchart port (a circle). */
  port: px(7),
  /** Floor for a flowchart block's name: below the readable zoom it shortens, never shrinks. */
  name: px(11),
  /** A block's state glyph on the flowchart. */
  status: px(10),
  /** Port and handle border. */
  hairline: px(1),
  /** Layout resize handle square. */
  handle: px(8),
  handleRadius: px(2),
  /** Rotation knob distance above the top edge. */
  rotateGap: px(16),
  /** Side handles only on edges at least this long on screen. */
  sideHandleMin: px(40),
  /** Selection outline padding around a footprint. */
  outlinePad: px(4),
  /** Alignment guide cross arm. */
  guideCross: px(2),
  /** Alignment guides snap within this distance. */
  snapDistance: px(8),
} as const satisfies Record<string, ScreenPx>;

/** A screen length in canvas units at `zoom` (canvas px for Process, metres × scale for Layout). */
export function toCanvas(length: ScreenPx, zoom: Zoom): number {
  return length / zoom;
}

/**
 * CSS custom properties for a zoomed canvas (set on the React Flow wrapper). Rules for nodes and
 * ports read these instead of fixed pixels; a test rejects fixed pixels in those rules.
 */
export function adornmentVars(zoom: Zoom) {
  const v = (length: ScreenPx) => `${toCanvas(length, zoom)}px`;
  return {
    "--adorn-ring": v(ADORNMENT.ring),
    "--adorn-halo": v(ADORNMENT.halo),
    "--adorn-port": v(ADORNMENT.port),
    "--adorn-hairline": v(ADORNMENT.hairline),
    "--adorn-status": v(ADORNMENT.status),
    "--adorn-name": v(ADORNMENT.name),
  } as const;
}
