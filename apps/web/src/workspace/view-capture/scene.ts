import { _roots, type RootState } from "@react-three/fiber";
import type { ViewCamera } from "@torvel/commands/wire";
import * as THREE from "three";
import type { FloorLayout } from "../../data/types.ts";
import { floorToWorld, footprintBounds } from "../three/framing.ts";
import type { Rect } from "./rasterize.ts";

/**
 * The 3D and plan canvases, read through react-three-fiber's root for each canvas: render a
 * frame on demand (they draw only when something changes), the camera, and where each object
 * lands on screen.
 */

export function sceneOf(canvas: HTMLCanvasElement): RootState | null {
  return _roots.get(canvas)?.store.getState() ?? null;
}

/** The canvas's picture now: a fresh frame, read before the browser can clear it. */
export function scenePixels(canvas: HTMLCanvasElement): string | null {
  const state = sceneOf(canvas);
  try {
    state?.advance(performance.now() / 1000);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

const v3 = (v: THREE.Vector3) => ({ x: round(v.x), y: round(v.y), z: round(v.z) });
const round = (n: number) => Math.round(n * 1000) / 1000;

export function sceneCamera(state: RootState): ViewCamera {
  const camera = state.camera;
  const controls = state.controls as { getTarget?: (v: THREE.Vector3) => THREE.Vector3 } | null;
  const target = controls?.getTarget ? v3(controls.getTarget(new THREE.Vector3())) : null;
  return camera instanceof THREE.PerspectiveCamera
    ? { kind: "perspective", position: v3(camera.position), target, fov: round(camera.fov) }
    : { kind: "orthographic", position: v3(camera.position), target, zoom: round(camera.zoom) };
}

const corner = new THREE.Vector3();
/** Height of the box projected for each footprint: about a machine's. */
const OBJECT_HEIGHT_M = 1.5;

/**
 * Each placed object's on-screen box in client pixels: its footprint on the floor, raised to
 * a machine's height, through the canvas's camera. Objects behind the camera are left out.
 */
export function footprintRects(state: RootState, layout: FloorLayout): Map<string, Rect> {
  const canvas = state.gl.domElement.getBoundingClientRect();
  const out = new Map<string, Rect>();
  state.camera.updateMatrixWorld();
  for (const id of Object.keys(layout.footprints)) {
    const b = footprintBounds(layout.footprints, [id]);
    if (b === null) continue;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let behind = false;
    for (let i = 0; i < 8; i++) {
      const [x, , z] = floorToWorld(layout, {
        x: i & 1 ? b.maxX : b.minX,
        y: i & 2 ? b.maxY : b.minY,
      });
      corner.set(x, i & 4 ? OBJECT_HEIGHT_M : 0, z).project(state.camera);
      if (corner.z < -1 || corner.z > 1) behind = true;
      const sx = canvas.left + ((corner.x + 1) / 2) * canvas.width;
      const sy = canvas.top + ((1 - corner.y) / 2) * canvas.height;
      minX = Math.min(minX, sx);
      minY = Math.min(minY, sy);
      maxX = Math.max(maxX, sx);
      maxY = Math.max(maxY, sy);
    }
    if (!behind) out.set(id, { x: minX, y: minY, width: maxX - minX, height: maxY - minY });
  }
  return out;
}
