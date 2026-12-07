import type { Movement } from "@torvel/contracts";
import type { FloorLayout, Footprint, XY } from "../../data/types.ts";

/**
 * Pure camera framing for the 3D view and the plan (adapted from Pascal editor's fit-scene
 * framing, MIT). Floor coordinates are metres from the floor's top-left corner (x right, y down
 * on the plan); world coordinates centre the floor at the origin with y up: world (x, 0, z) =
 * floor (x - width/2, y - depth/2).
 */
export type Vec3 = readonly [number, number, number];

export function floorToWorld(layout: Pick<FloorLayout, "width" | "depth">, p: XY): Vec3 {
  return [p.x - layout.width / 2, 0, p.y - layout.depth / 2];
}

export function worldToFloor(
  layout: Pick<FloorLayout, "width" | "depth">,
  x: number,
  z: number,
): XY {
  return { x: x + layout.width / 2, y: z + layout.depth / 2 };
}

/**
 * The world move that keeps every floor point where it was on screen when the floor is resized:
 * world coordinates centre the floor, so growing it slides the floor's contents the other way.
 */
export function floorResizeShift(
  prev: Pick<FloorLayout, "width" | "depth">,
  next: Pick<FloorLayout, "width" | "depth">,
): { x: number; z: number } {
  return { x: (prev.width - next.width) / 2, z: (prev.depth - next.depth) / 2 };
}

export interface Bounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** Floor-space bounds of footprints (all of them, or `ids`); null when there are none. */
export function footprintBounds(
  footprints: Readonly<Record<string, Footprint>>,
  ids?: readonly string[],
): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const id of ids ?? Object.keys(footprints)) {
    const fp = footprints[id];
    if (!fp) continue;
    const turned = Math.abs(Math.round(fp.rotation / 90)) % 2 === 1;
    const hw = (turned ? fp.d : fp.w) / 2;
    const hd = (turned ? fp.w : fp.d) / 2;
    minX = Math.min(minX, fp.x - hw);
    minY = Math.min(minY, fp.y - hd);
    maxX = Math.max(maxX, fp.x + hw);
    maxY = Math.max(maxY, fp.y + hd);
  }
  return minX === Infinity ? null : { minX, minY, maxX, maxY };
}

/**
 * Bounds of everything in the scene: the footprints and what is drawn for people and vehicles
 * (walls, areas, roads); null when there is nothing.
 */
export function sceneBounds(
  footprints: Readonly<Record<string, Footprint>>,
  movement: Movement,
): Bounds | null {
  const points = [
    ...(movement.pedestrians?.walls.flat() ?? []),
    ...(movement.pedestrians?.areas.flatMap((a) => a.polygon) ?? []),
    ...(movement.pedestrians?.sources.flatMap((s) => s.polygon) ?? []),
    ...(movement.traffic?.roads.flatMap((x) => x.points) ?? []),
  ];
  const fp = footprintBounds(footprints);
  if (points.length === 0) return fp;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return {
    minX: Math.min(fp?.minX ?? Infinity, ...xs),
    minY: Math.min(fp?.minY ?? Infinity, ...ys),
    maxX: Math.max(fp?.maxX ?? -Infinity, ...xs),
    maxY: Math.max(fp?.maxY ?? -Infinity, ...ys),
  };
}

/** The whole floor as bounds, for fitting an empty or sparse scene. */
export const floorBounds = (layout: Pick<FloorLayout, "width" | "depth">): Bounds => ({
  minX: 0,
  minY: 0,
  maxX: layout.width,
  maxY: layout.depth,
});

/** Fit margin around the bounding sphere, and the smallest radius a fit will frame. */
export const FIT_MARGIN = 1.45;
export const MIN_FIT_RADIUS = 3;

export interface Sphere {
  readonly center: Vec3;
  readonly radius: number;
}

/** Bounding sphere of floor bounds in world space, × margin, never below `minRadius`. */
export function fitSphere(
  layout: Pick<FloorLayout, "width" | "depth">,
  b: Bounds,
  opts: { margin?: number; minRadius?: number; height?: number } = {},
): Sphere {
  const { margin = FIT_MARGIN, minRadius = MIN_FIT_RADIUS, height = 1 } = opts;
  const w = b.maxX - b.minX;
  const d = b.maxY - b.minY;
  const [cx, , cz] = floorToWorld(layout, { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });
  return {
    center: [cx, height / 2, cz],
    radius: Math.max((Math.hypot(w, d, height) / 2) * margin, minRadius),
  };
}

/** How far a view must stand back, and how wide it must be, to show every point. */
export interface ViewFit {
  /** Perspective: camera distance from `center` so every point is inside the frustum. */
  readonly distance: number;
  /** Orthographic: half extents of the points across and up the view, metres. */
  readonly halfWidth: number;
  readonly halfHeight: number;
}

/**
 * Tight framing for a camera looking at `center` from (azimuth, polar) (camera-controls'
 * spherical angles): projects each point onto the view's right/up/forward axes and takes the
 * nearest distance at which none falls outside the field of view. Unlike a bounding sphere it
 * does not waste the long side of an elongated line.
 */
export function fitView(
  points: readonly Vec3[],
  center: Vec3,
  view: {
    azimuth: number;
    polar: number;
    fovDeg: number;
    aspect: number;
    margin?: number;
    /** Vertical margin when it differs (overlay bands above and below); `margin` otherwise. */
    marginY?: number;
  },
): ViewFit {
  const margin = view.margin ?? 1.12;
  const marginY = view.marginY ?? margin;
  const { azimuth: th, polar: ph } = view;
  const back: Vec3 = [Math.sin(ph) * Math.sin(th), Math.cos(ph), Math.sin(ph) * Math.cos(th)];
  const fwd: Vec3 = [-back[0], -back[1], -back[2]];
  const right: Vec3 = [Math.cos(th), 0, -Math.sin(th)];
  const up: Vec3 = [
    right[1] * fwd[2] - right[2] * fwd[1],
    right[2] * fwd[0] - right[0] * fwd[2],
    right[0] * fwd[1] - right[1] * fwd[0],
  ];
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const tan = Math.tan((view.fovDeg * Math.PI) / 360);
  const tanV = tan / marginY;
  const tanH = (tan * view.aspect) / margin;
  let distance = 0;
  let halfWidth = 0;
  let halfHeight = 0;
  for (const q of points) {
    const p: Vec3 = [q[0] - center[0], q[1] - center[1], q[2] - center[2]];
    const x = Math.abs(dot(p, right));
    const y = Math.abs(dot(p, up));
    const z = dot(p, fwd);
    distance = Math.max(distance, x / tanH - z, y / tanV - z);
    halfWidth = Math.max(halfWidth, x * margin);
    halfHeight = Math.max(halfHeight, y * marginY);
  }
  return { distance, halfWidth, halfHeight };
}

/** The eight corners of floor bounds raised to `height`, in world coordinates. */
export function boundsCorners(
  layout: Pick<FloorLayout, "width" | "depth">,
  b: Bounds,
  height: number,
): Vec3[] {
  const out: Vec3[] = [];
  for (const x of [b.minX, b.maxX])
    for (const y of [b.minY, b.maxY]) {
      const [wx, , wz] = floorToWorld(layout, { x, y });
      out.push([wx, 0, wz], [wx, height, wz]);
    }
  return out;
}

/** Camera distance at which a sphere of `radius` fills a perspective view without clipping. */
export function fitDistance(radius: number, fovDeg: number, aspect: number): number {
  const vFov = (fovDeg * Math.PI) / 180;
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
  const half = Math.min(vFov, hFov) / 2;
  return radius / Math.sin(half);
}

/** Orthographic zoom (pixels per metre) that fits a sphere of `radius` in a viewport. */
export function fitOrthoZoom(radius: number, viewport: { width: number; height: number }): number {
  return Math.min(viewport.width, viewport.height) / (2 * radius);
}

/** Width of floor visible at the target, metres; the quantity Layout and 3D keep in sync. */
export function perspectiveViewWidth(distance: number, fovDeg: number, aspect: number): number {
  return 2 * distance * Math.tan((fovDeg * Math.PI) / 180 / 2) * aspect;
}

/** Inverse of `perspectiveViewWidth`. */
export function distanceForViewWidth(width: number, fovDeg: number, aspect: number): number {
  return width / (2 * Math.tan((fovDeg * Math.PI) / 180 / 2) * aspect);
}

/** Top view toggles: from near-overhead back to 45°, from anything else to straight down. */
export const TOP_VIEW_EPSILON = 0.1;
export function topViewPolar(currentPolar: number): number {
  return currentPolar < TOP_VIEW_EPSILON ? Math.PI / 4 : 0;
}

/** Orbit ±90°: snap to the nearest quarter turn, then step one quarter turn. */
export function orbitQuarter(azimuth: number, direction: 1 | -1): number {
  const q = Math.PI / 2;
  return Math.round(azimuth / q) * q + direction * q;
}

/** Plan view transform: pixels per metre and the floor origin's screen offset. */
export interface PlanView {
  readonly s: number;
  readonly tx: number;
  readonly ty: number;
}

export const PLAN_MIN_SCALE = 4;
export const PLAN_MAX_SCALE = 160;

/** Fits floor bounds into a viewport with `pad` pixels of margin. */
export function fitPlan(b: Bounds, size: { w: number; h: number }, pad = 48): PlanView {
  const bw = Math.max(1, b.maxX - b.minX);
  const bd = Math.max(1, b.maxY - b.minY);
  const s = Math.max(
    PLAN_MIN_SCALE,
    Math.min(PLAN_MAX_SCALE, (size.w - pad * 2) / bw, (size.h - pad * 2) / bd),
  );
  return {
    s,
    tx: size.w / 2 - ((b.minX + b.maxX) / 2) * s,
    ty: size.h / 2 - ((b.minY + b.maxY) / 2) * s,
  };
}

/**
 * The plan's first view, alone or when split view opens: the floor, framed. Never the 3D
 * camera's pose, which after an orbit or a dolly to the cursor can look far off the floor.
 */
export function openingPlanView(
  layout: Pick<FloorLayout, "width" | "depth">,
  size: { w: number; h: number },
): PlanView {
  return fitPlan(floorBounds(layout), size);
}

/** Zooms a plan view by `k` about a screen point, clamped to the plan's scale range. */
export function zoomPlanAt(v: PlanView, k: number, px: number, py: number): PlanView {
  const s = Math.max(PLAN_MIN_SCALE, Math.min(PLAN_MAX_SCALE, v.s * k));
  const f = s / v.s;
  return { s, tx: px - (px - v.tx) * f, ty: py - (py - v.ty) * f };
}

/** The floor point at the plan's screen centre and the floor width it shows. */
export function planCenter(v: PlanView, size: { w: number; h: number }) {
  return {
    target: { x: (size.w / 2 - v.tx) / v.s, y: (size.h / 2 - v.ty) / v.s },
    viewWidth: size.w / v.s,
  };
}

/** A plan view centred on `target` showing `viewWidth` metres across. */
export function planFromCenter(
  target: XY,
  viewWidth: number,
  size: { w: number; h: number },
): PlanView {
  const s = Math.max(PLAN_MIN_SCALE, Math.min(PLAN_MAX_SCALE, size.w / Math.max(0.01, viewWidth)));
  return { s, tx: size.w / 2 - target.x * s, ty: size.h / 2 - target.y * s };
}

/** Topmost footprint (last in draw order) containing a floor point, or null. */
export function footprintAt(
  footprints: Readonly<Record<string, Footprint>>,
  order: readonly string[],
  p: XY,
): string | null {
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    if (id === undefined) continue;
    const b = footprintBounds(footprints, [id]);
    if (b && p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY) return id;
  }
  return null;
}

/** Footprints whose bounds intersect a floor rectangle given by two corners. */
export function footprintsIn(
  footprints: Readonly<Record<string, Footprint>>,
  order: readonly string[],
  a: XY,
  b: XY,
): string[] {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  return order.filter((id) => {
    const f = footprintBounds(footprints, [id]);
    return f !== null && f.minX <= maxX && f.maxX >= minX && f.minY <= maxY && f.maxY >= minY;
  });
}

/** The 3D view's camera and what its fit must keep clear. */
export const SCENE_VIEW = {
  fovDeg: 36,
  /** The angle a new scene opens at. */
  start: { azimuth: -0.42, polar: 0.92 },
  /** Height framed above the floor: machines and their state lights. */
  frameHeight: 2.4,
  /**
   * Screen pixels at the top and bottom of the canvas that overlays cover: the colour legend
   * (top) and the view toolbar (bottom). The fit keeps the scene between them.
   */
  overlayInsetPx: 64,
} as const;

/** Breathing room around the scene; vertically it also clears the overlay bands. */
const BASE_MARGIN = 1.12;

/**
 * The perspective (or orthographic) fit of `bounds` seen from (azimuth, polar) in a canvas of
 * `canvas` pixels, clear of the overlays: centre to look at, distance and half extents.
 */
export function sceneFit(
  layout: Pick<FloorLayout, "width" | "depth">,
  bounds: Bounds,
  view: { azimuth: number; polar: number; canvas: { width: number; height: number } },
): { center: Vec3; fit: ViewFit } {
  const { width, height } = view.canvas;
  const clear = Math.max(1, height - 2 * SCENE_VIEW.overlayInsetPx);
  const center = fitSphere(layout, bounds, { height: 1.5 }).center;
  const fit = fitView(boundsCorners(layout, bounds, SCENE_VIEW.frameHeight), center, {
    azimuth: view.azimuth,
    polar: view.polar,
    fovDeg: SCENE_VIEW.fovDeg,
    aspect: width / Math.max(1, height),
    margin: BASE_MARGIN,
    marginY: BASE_MARGIN * (height / clear),
  });
  return { center, fit };
}
