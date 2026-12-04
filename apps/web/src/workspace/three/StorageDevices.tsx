import { useFrame } from "@react-three/fiber";
import type { DeviceAt } from "@torvel/contracts";
import type { SceneTheme } from "@torvel/ui";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { motionFeed } from "../../data/motion-feed.ts";
import { elevationOf } from "../../data/space.ts";
import type { Footprint, ModelDocument } from "../../data/types.ts";
import { playheadMs } from "../../state/frame-bus.ts";
import { floorToWorld } from "./framing.ts";
import { CRANE_RAIL, JIB_MAST } from "./machine-parts.ts";

/**
 * Crane bridges with their trolley and hook (and legs on a gantry), jib arms with their hook,
 * and lift cabins, where the run's motion log puts
 * them at the playhead (packages/contracts/src/motion.ts, `devices`). A device that has not
 * moved yet stands where the engine starts it: crane 1 at the runway's left end, crane 2 at its
 * right, a cabin at its own level. Placed on every rendered frame, no React renders.
 */

interface Device {
  readonly object: string;
  readonly unit: number;
  readonly kind: "crane" | "gantry" | "jib" | "lift";
  readonly fp: Footprint;
  readonly base: number;
}

const o = new THREE.Object3D();
const BRIDGE = 0.5;
const HOOK = 0.4;
const CABIN = 2.2;

function useDevices(doc: ModelDocument): Device[] {
  return useMemo(() => {
    const out: Device[] = [];
    for (const id of doc.order) {
      const b = doc.blocks[id];
      const fp = doc.layout.footprints[id];
      if (!b || !fp || (b.kind !== "crane" && b.kind !== "jib" && b.kind !== "lift")) continue;
      const base = elevationOf(doc.space.levels, fp.level);
      const units = b.kind === "crane" ? b.cranes : 1;
      const kind = b.kind === "crane" && b.support === "gantry" ? "gantry" : b.kind;
      for (let unit = 0; unit < units; unit++) out.push({ object: id, unit, kind, fp, base });
    }
    return out;
  }, [doc]);
}

/**
 * Where a device stands before its first move, in its own terms: a crane's metres along and
 * across; a jib's degrees and metres out (half its reach, along its own x axis).
 */
const startOf = (d: Device): DeviceAt => ({
  object: d.object,
  unit: d.unit,
  x: d.kind !== "jib" && d.kind !== "lift" && d.unit === 1 ? d.fp.w : 0,
  y: d.kind === "jib" ? Math.min(d.fp.w, d.fp.d) / 4 : 0,
  z: d.kind === "lift" ? d.base : 0,
});

/** A point in the device's own metres (along its width from the left, across from the front). */
function world(doc: ModelDocument, fp: Footprint, along: number, across: number): [number, number] {
  const lx = along - fp.w / 2;
  const lz = across - fp.d / 2;
  const a = (fp.rotation * Math.PI) / 180;
  const [x, , z] = floorToWorld(doc.layout, {
    x: fp.x + lx * Math.cos(a) - lz * Math.sin(a),
    y: fp.y + lx * Math.sin(a) + lz * Math.cos(a),
  });
  return [x, z];
}

export function StorageDevices({ doc, theme }: { doc: ModelDocument; theme: SceneTheme }) {
  const devices = useDevices(doc);
  const bridges = useRef<THREE.InstancedMesh>(null);
  const hooks = useRef<THREE.InstancedMesh>(null);
  const cabins = useRef<THREE.InstancedMesh>(null);
  const legs = useRef<THREE.InstancedMesh>(null);
  const arms = useRef<THREE.InstancedMesh>(null);
  const count = (...kinds: Device["kind"][]) =>
    devices.filter((d) => kinds.includes(d.kind)).length;
  const cranes = count("crane", "gantry", "jib");
  const lifts = count("lift");
  const gantries = count("gantry");
  const jibs = count("jib");

  useFrame(() => {
    const t = playheadMs(performance.now());
    const now = new Map(
      (t === null ? [] : motionFeed.store.devices.at(t)).map((p) => [`${p.object} ${p.unit}`, p]),
    );
    let c = 0;
    let l = 0;
    let g = 0;
    let j = 0;
    for (const d of devices) {
      const at = now.get(`${d.object} ${d.unit}`) ?? startOf(d);
      const turn = (-d.fp.rotation * Math.PI) / 180;
      if (d.kind === "jib") {
        // at.x is the arm's angle from the jib's own x axis, at.y the hook's distance out.
        const a = (at.x * Math.PI) / 180;
        const reach = Math.min(d.fp.w, d.fp.d) / 2;
        const along = (r: number): [number, number] =>
          world(doc, d.fp, d.fp.w / 2 + r * Math.cos(a), d.fp.d / 2 + r * Math.sin(a));
        const [ax, az] = along(reach / 2);
        o.position.set(ax, d.base + JIB_MAST, az);
        o.rotation.set(0, turn - a, 0);
        o.scale.set(reach, BRIDGE * 0.6, BRIDGE * 0.6);
        o.updateMatrix();
        arms.current?.setMatrixAt(j++, o.matrix);
        const [hx, hz] = along(at.y);
        o.position.set(hx, d.base + JIB_MAST - 1 + at.z, hz);
        o.rotation.set(0, turn, 0);
        o.scale.set(HOOK, HOOK, HOOK);
        o.updateMatrix();
        hooks.current?.setMatrixAt(c, o.matrix);
        o.scale.set(0, 0, 0);
        o.updateMatrix();
        bridges.current?.setMatrixAt(c, o.matrix);
        c++;
      } else if (d.kind === "crane" || d.kind === "gantry") {
        const [bx, bz] = world(doc, d.fp, at.x, d.fp.d / 2);
        o.position.set(bx, d.base + CRANE_RAIL + BRIDGE / 2, bz);
        o.rotation.set(0, turn, 0);
        o.scale.set(BRIDGE, BRIDGE, d.fp.d);
        o.updateMatrix();
        bridges.current?.setMatrixAt(c, o.matrix);
        const [hx, hz] = world(doc, d.fp, at.x, at.y);
        // The hook hangs a metre under the bridge, lower by however far it is let down.
        o.position.set(hx, d.base + CRANE_RAIL - 1 + at.z, hz);
        o.scale.set(HOOK, HOOK, HOOK);
        o.updateMatrix();
        hooks.current?.setMatrixAt(c, o.matrix);
        c++;
        if (d.kind === "gantry")
          for (const side of [0, 1]) {
            const [lx, lz] = world(doc, d.fp, at.x, side * d.fp.d);
            o.position.set(lx, d.base + CRANE_RAIL / 2, lz);
            o.scale.set(0.3, CRANE_RAIL, 0.3);
            o.updateMatrix();
            legs.current?.setMatrixAt(g++, o.matrix);
          }
      } else {
        const [x, z] = world(doc, d.fp, d.fp.w / 2, d.fp.d / 2);
        o.position.set(x, at.z + CABIN / 2, z);
        o.rotation.set(0, turn, 0);
        o.scale.set(d.fp.w * 0.8, CABIN, d.fp.d * 0.8);
        o.updateMatrix();
        cabins.current?.setMatrixAt(l++, o.matrix);
      }
    }
    for (const m of [bridges.current, hooks.current, cabins.current, legs.current, arms.current]) {
      if (!m) continue;
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
    }
  });

  return (
    <>
      {cranes > 0 && (
        <>
          <instancedMesh
            key={`b${cranes}`}
            ref={bridges}
            args={[undefined, undefined, cranes]}
            castShadow
          >
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial color={theme.clay.machine} roughness={0.7} />
          </instancedMesh>
          <instancedMesh
            key={`h${cranes}`}
            ref={hooks}
            args={[undefined, undefined, cranes]}
            castShadow
          >
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial color={theme.clay.machineShade} roughness={0.7} />
          </instancedMesh>
        </>
      )}
      {gantries > 0 && (
        <instancedMesh
          key={`g${gantries}`}
          ref={legs}
          args={[undefined, undefined, gantries * 2]}
          castShadow
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color={theme.clay.machineShade} roughness={0.7} />
        </instancedMesh>
      )}
      {jibs > 0 && (
        <instancedMesh key={`a${jibs}`} ref={arms} args={[undefined, undefined, jibs]} castShadow>
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color={theme.clay.machine} roughness={0.7} />
        </instancedMesh>
      )}
      {lifts > 0 && (
        <instancedMesh
          key={`c${lifts}`}
          ref={cabins}
          args={[undefined, undefined, lifts]}
          castShadow
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial
            color={theme.clay.machine}
            roughness={0.7}
            transparent
            opacity={0.55}
          />
        </instancedMesh>
      )}
    </>
  );
}
