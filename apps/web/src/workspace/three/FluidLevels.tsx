import { useThree } from "@react-three/fiber";
import type { SceneTheme } from "@torvel/ui";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { ModelDocument } from "../../data/types.ts";
import { useRun } from "../../state/run-store.ts";
import { floorToWorld } from "./framing.ts";
import { PIPE_Y, TANK_H } from "./machine-parts.ts";
import { clay } from "./materials.ts";

const UNIT_CYLINDER = new THREE.CylinderGeometry(0.5, 0.5, 1, 24);
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const noRaycast = () => null;

const tmp = {
  place: new THREE.Matrix4(),
  part: new THREE.Matrix4(),
  q: new THREE.Quaternion(),
  e: new THREE.Euler(),
  p: new THREE.Vector3(),
  s: new THREE.Vector3(),
};

/** The footprint's floor placement, as `machine-parts` places a machine's parts. */
function place(doc: ModelDocument, id: string): THREE.Matrix4 | null {
  const fp = doc.layout.footprints[id];
  if (!fp) return null;
  const [x, , z] = floorToWorld(doc.layout, fp);
  tmp.e.set(0, (-fp.rotation * Math.PI) / 180, 0);
  tmp.q.setFromEuler(tmp.e);
  return tmp.place.compose(tmp.p.set(x, 0, z), tmp.q, tmp.s.set(1, 1, 1));
}

/**
 * The fluid a run holds and moves, drawn from the run store without React renders: each tank's
 * liquid rises in its frame with the level, and a pipe or valve carrying fluid shows a band along
 * its run, as thick as its share of the fastest flow in the model.
 */
export function FluidLevels({ doc, theme }: { doc: ModelDocument; theme: SceneTheme }) {
  const tanks = useRef<THREE.InstancedMesh>(null);
  const runs = useRef<THREE.InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  const ids = useMemo(() => {
    const of = (kinds: readonly string[]) =>
      doc.order.filter((id) => kinds.includes(doc.blocks[id]?.kind ?? ""));
    return { tanks: of(["tank"]), runs: of(["pipe", "valve"]) };
  }, [doc]);
  const material = useMemo(() => clay(theme, "conveyor"), [theme]);

  useLayoutEffect(() => {
    const t = tanks.current;
    const r = runs.current;
    if (!t || !r) return;
    const paint = () => {
      const blocks = useRun.getState().slow?.blocks;
      let n = 0;
      for (const id of ids.tanks) {
        const f = blocks?.[id]?.fluid;
        const at = place(doc, id);
        const fp = doc.layout.footprints[id];
        if (!f || f.capacity === null || f.amount <= 0 || !at || !fp) continue;
        const h = (TANK_H - 0.12) * Math.min(1, f.amount / f.capacity);
        const d = Math.min(fp.w, fp.d) * 0.8;
        tmp.part.compose(tmp.p.set(0, 0.1 + h / 2, 0), tmp.q.identity(), tmp.s.set(d, h, d));
        t.setMatrixAt(n++, at.multiply(tmp.part));
      }
      t.count = n;
      t.instanceMatrix.needsUpdate = true;
      t.computeBoundingSphere();
      let fastest = 0;
      for (const id of ids.runs) fastest = Math.max(fastest, blocks?.[id]?.fluid?.rate ?? 0);
      let m = 0;
      for (const id of ids.runs) {
        const rate = blocks?.[id]?.fluid?.rate ?? 0;
        const at = place(doc, id);
        const fp = doc.layout.footprints[id];
        if (rate <= 0 || fastest <= 0 || !at || !fp) continue;
        const thick = 0.06 + 0.12 * (rate / fastest);
        tmp.part.compose(
          tmp.p.set(0, PIPE_Y + 0.1 + thick / 2, 0),
          tmp.q.identity(),
          tmp.s.set(fp.w * 0.92, thick, 0.12),
        );
        r.setMatrixAt(m++, at.multiply(tmp.part));
      }
      r.count = m;
      r.instanceMatrix.needsUpdate = true;
      r.computeBoundingSphere();
      invalidate();
    };
    paint();
    return useRun.subscribe((s, prev) => {
      if (s.slow !== prev.slow) paint();
    });
  }, [doc, ids, invalidate]);

  return (
    <>
      <instancedMesh
        ref={tanks}
        args={[UNIT_CYLINDER, undefined, Math.max(1, ids.tanks.length)]}
        material={material}
        count={0}
        castShadow
        raycast={noRaycast}
        userData={{ signal: true }}
      />
      <instancedMesh
        ref={runs}
        args={[UNIT_BOX, undefined, Math.max(1, ids.runs.length)]}
        material={material}
        count={0}
        raycast={noRaycast}
        userData={{ signal: true }}
      />
    </>
  );
}
