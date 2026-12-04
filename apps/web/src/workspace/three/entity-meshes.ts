import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { PackGeometry } from "./mesh-pack.ts";
import { SURFACE } from "./motion/place.ts";

/**
 * What the 3D view draws for a moving entity and for the vehicle carrying it: a pack mesh when
 * it has loaded, else a parametric shape of the same size. Entity geometry has its base at
 * y = 0 and its long side along +x (the travel direction); a carrier has the load's centre at
 * the origin and `deck` is the height the load rides at.
 */
export interface EntityShapes {
  readonly entity: THREE.BufferGeometry;
  /** Lit (a mesh with form to show) or flat-coloured (the parametric box, an unlit token). */
  readonly entityLit: boolean;
  readonly carrierBody: THREE.BufferGeometry;
  readonly carrierShade: THREE.BufferGeometry | null;
  readonly deck: number;
}

/** A plastic tote, bottom at y = 0. */
const TOTE = (() => {
  const g = new RoundedBoxGeometry(0.42, 0.24, 0.32, 2, 0.035);
  g.translate(0, 0.12, 0);
  return g;
})();

/** A small mobile robot with its deck at SURFACE.carrier. */
const ROBOT = (() => {
  const g = new RoundedBoxGeometry(0.7, 0.3, 0.52, 2, 0.06);
  g.translate(0, 0.17, 0);
  return g;
})();

const PARAMETRIC: EntityShapes = {
  entity: TOTE,
  entityLit: false,
  carrierBody: ROBOT,
  carrierShade: null,
  deck: SURFACE.carrier,
};

/** The pack tote's size (0.3 m long) scaled to the parametric tote's length, long side on x. */
const TOTE_SCALE = 1.4;

function tote(g: PackGeometry): THREE.BufferGeometry {
  const parts = g.shade ? [g.body, g.shade] : [g.body];
  const merged = mergeGeometries(parts.map((p) => p.clone())) ?? g.body.clone();
  return merged.rotateY(Math.PI / 2).scale(TOTE_SCALE, TOTE_SCALE, TOTE_SCALE);
}

/** Forks of a compact counterbalance truck: about 1.1 m long; the front 0.4 m is fork only. */
const FORK_LENGTH = 1.1;
const FORK_TIP = 0.4;

/**
 * The forklift turned so its forks point along +x and shifted so the middle of the forks is at
 * the origin; the deck is the top of the forks (the highest point near their tips).
 */
function forklift(g: PackGeometry): Pick<EntityShapes, "carrierBody" | "carrierShade" | "deck"> {
  const body = g.body.clone().rotateY(Math.PI / 2);
  const shade = g.shade?.clone().rotateY(Math.PI / 2) ?? null;
  const parts = shade ? [body, shade] : [body];
  const box = new THREE.Box3();
  for (const geom of parts)
    box.union(
      new THREE.Box3().setFromBufferAttribute(
        geom.getAttribute("position") as THREE.BufferAttribute,
      ),
    );
  const front = box.max.x;
  let forkTop = 0;
  for (const geom of parts) {
    const p = geom.getAttribute("position");
    for (let i = 0; i < p.count; i++)
      if (p.getX(i) > front - FORK_TIP && p.getY(i) < 0.3) forkTop = Math.max(forkTop, p.getY(i));
  }
  const centre = front - FORK_LENGTH / 2;
  body.translate(-centre, 0, 0);
  shade?.translate(-centre, 0, 0);
  return { carrierBody: body, carrierShade: shade, deck: forkTop };
}

export function entityShapes(pack: {
  tote?: PackGeometry | undefined;
  forklift?: PackGeometry | undefined;
}): EntityShapes {
  return {
    ...PARAMETRIC,
    ...(pack.tote ? { entity: tote(pack.tote), entityLit: true } : {}),
    ...(pack.forklift ? forklift(pack.forklift) : {}),
  };
}
