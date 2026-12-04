import { sampleRamp } from "@torvel/ui";
import * as THREE from "three";

/**
 * Geometry for what movement draws on the floor, built from floor metres. `world` maps a floor
 * point to scene x and z (framing.ts floorToWorld); every surface lies flat at height `y`.
 */

type Pt = readonly [number, number];
export type ToWorld = (p: Pt) => readonly [number, number];

/** A filled polygon (an area, a walker source). */
export function polygonGeometry(poly: readonly Pt[], world: ToWorld, y: number) {
  const contour = poly.map((p) => new THREE.Vector2(p[0], p[1]));
  const faces = THREE.ShapeUtils.triangulateShape(contour, []);
  const pos = new Float32Array(faces.length * 9);
  let k = 0;
  for (const f of faces)
    for (const i of f) {
      const [x, z] = world(poly[i] as Pt);
      pos[k++] = x;
      pos[k++] = y;
      pos[k++] = z;
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** A flat band `width` wide along a polyline (a road's pavement), mitred at each corner. */
export function ribbonGeometry(points: readonly Pt[], width: number, world: ToWorld, y: number) {
  const pos: number[] = [];
  const half = width / 2;
  const normalAt = (i: number): [number, number] => {
    const a = points[Math.max(0, i - 1)] as Pt;
    const b = points[Math.min(points.length - 1, i + 1)] as Pt;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    return [-dy / len, dx / len];
  };
  const edge = (i: number, side: number): readonly [number, number] => {
    const p = points[i] as Pt;
    const [nx, ny] = normalAt(i);
    return world([p[0] + nx * half * side, p[1] + ny * half * side]);
  };
  for (let i = 1; i < points.length; i++) {
    const a0 = edge(i - 1, -1);
    const a1 = edge(i - 1, 1);
    const b0 = edge(i, -1);
    const b1 = edge(i, 1);
    pos.push(a0[0], y, a0[1], b0[0], y, b0[1], a1[0], y, a1[1]);
    pos.push(a1[0], y, a1[1], b0[0], y, b0[1], b1[0], y, b1[1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Each straight piece of a polyline: its middle, length and heading (radians about +y). */
export function segments(points: readonly Pt[], world: ToWorld) {
  const out: { x: number; z: number; length: number; angle: number }[] = [];
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = world(points[i - 1] as Pt);
    const [bx, bz] = world(points[i] as Pt);
    out.push({
      x: (ax + bx) / 2,
      z: (az + bz) / 2,
      length: Math.hypot(bx - ax, bz - az),
      angle: -Math.atan2(bz - az, bx - ax),
    });
  }
  return out;
}

/**
 * A density grid as a texture: each cell coloured on the sequential ramp by walkers per m²
 * over `scale` (the ramp tops out there), transparent where nobody stood.
 */
export function densityTexture(values: readonly number[], nx: number, ny: number, scale: number) {
  const data = new Uint8Array(nx * ny * 4);
  for (let i = 0; i < nx * ny; i++) {
    const v = values[i] ?? 0;
    if (v <= 0) continue;
    const t = Math.min(1, v / scale);
    // Cells someone barely crossed would tint the whole floor; leave them clear.
    if (t < 0.04) continue;
    // sRGB bytes straight from the ramp; the texture is tagged sRGB.
    const hex = sampleRamp("sequential", t);
    for (let c = 0; c < 3; c++)
      data[i * 4 + c] = Number.parseInt(hex.slice(1 + 2 * c, 3 + 2 * c), 16);
    data[i * 4 + 3] = Math.round(120 + 110 * t);
  }
  const tex = new THREE.DataTexture(data, nx, ny, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
