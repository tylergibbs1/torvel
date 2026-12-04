import { useThree } from "@react-three/fiber";
import type { ThemeName } from "@torvel/ui";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { pathPoints } from "../../data/geometry.ts";
import type { ModelDocument } from "../../data/types.ts";
import type { CanvasId } from "../canvas/spatial-store.ts";
import { watchColourField } from "../colour-by/live.ts";
import { floorToWorld, footprintBounds } from "./framing.ts";
import { signalMaterial } from "./materials.ts";

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const noRaycast = () => null;
const RIBBON_WIDTH = 0.32;

interface Leg {
  readonly path: string;
  readonly mid: [number, number, number];
  readonly length: number;
  readonly angle: number;
}

/**
 * "Colour by: Flow" on the floor: an unlit ribbon along each path, coloured and widened by its
 * throughput, so the busiest routes read at a glance. Painted imperatively from the colour
 * field; hidden in every other mode.
 */
export function FlowRibbons({
  canvas,
  doc,
  theme,
}: {
  canvas: CanvasId;
  doc: ModelDocument;
  theme: ThemeName;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  const material = useMemo(() => signalMaterial(), []);
  const legs = useMemo(() => {
    const out: Leg[] = [];
    for (const p of doc.layout.paths) {
      const pts = pathPoints(doc.layout, p);
      const y = p.via.length === 0 ? 0.7 : 0.03;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        if (!a || !b) continue;
        const [ax, , az] = floorToWorld(doc.layout, a);
        const [bx, , bz] = floorToWorld(doc.layout, b);
        out.push({
          path: p.id,
          mid: [(ax + bx) / 2, y, (az + bz) / 2],
          length: Math.hypot(bx - ax, bz - az),
          angle: Math.atan2(bz - az, bx - ax),
        });
      }
    }
    return out;
  }, [doc.layout]);

  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const c = new THREE.Color();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const mat = new THREE.Matrix4();
    return watchColourField(canvas, doc, theme, (field) => {
      let n = 0;
      for (const leg of legs) {
        const enc = field.paths.get(leg.path);
        if (!enc) continue;
        q.setFromEuler(e.set(0, -leg.angle, 0));
        mat.compose(
          new THREE.Vector3(...leg.mid),
          q,
          new THREE.Vector3(leg.length, 0.02, RIBBON_WIDTH * enc.width),
        );
        m.setMatrixAt(n, mat);
        m.setColorAt(n, c.set(enc.colour));
        n++;
      }
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
      invalidate();
    });
  }, [canvas, doc, theme, legs, invalidate]);

  return (
    <instancedMesh
      ref={ref}
      args={[UNIT_BOX, undefined, Math.max(1, legs.length)]}
      material={material}
      count={0}
      raycast={noRaycast}
      userData={{ signal: true }}
    />
  );
}

/**
 * The plan's tint: an unlit fill over each encoded footprint, in the legend's exact colour
 * (the plan is flat, so nothing is lost by not shading it).
 */
export function FootprintTints({ doc, theme }: { doc: ModelDocument; theme: ThemeName }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  const material = useMemo(() => signalMaterial(), []);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const c = new THREE.Color();
    const mat = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    return watchColourField("plan", doc, theme, (field) => {
      let n = 0;
      for (const [id, enc] of field.objects) {
        const b = footprintBounds(doc.layout.footprints, [id]);
        if (!b) continue;
        const [x, , z] = floorToWorld(doc.layout, {
          x: (b.minX + b.maxX) / 2,
          y: (b.minY + b.maxY) / 2,
        });
        mat.compose(
          new THREE.Vector3(x, 0.05, z),
          q,
          new THREE.Vector3((b.maxX - b.minX) * 0.86, 0.01, (b.maxY - b.minY) * 0.86),
        );
        m.setMatrixAt(n, mat);
        m.setColorAt(n, c.set(enc.colour));
        n++;
      }
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
      invalidate();
    });
  }, [doc, theme, invalidate]);
  return (
    <instancedMesh
      ref={ref}
      args={[UNIT_BOX, undefined, Math.max(1, doc.order.length)]}
      material={material}
      count={0}
      raycast={noRaycast}
    />
  );
}
