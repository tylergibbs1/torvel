import { runDrawnMovement } from "@torvel/commands/movement-run";
import { loadSample } from "@torvel/fixtures";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { filesToDocument } from "../../src/data/server/mapping/to-document.ts";
import { placeAgents, VEHICLE, widest } from "../../src/workspace/movement/agents.ts";
import type { ToWorld } from "../../src/workspace/movement/mesh.ts";
import { floorToWorld } from "../../src/workspace/three/framing.ts";

const doc = filesToDocument(loadSample("site-entrance"));
const run = runDrawnMovement(doc.movement, {
  duration: { value: 5, unit: "min" },
  seed: 1,
  track: { sampleMs: 500, fromMs: 0, maxRows: 2_000_000 },
});
const log = run.traffic?.track;
const world: ToWorld = (p) => {
  const [x, , z] = floorToWorld(doc.layout, { x: p[0], y: p[1] });
  return [x, z];
};

/** What the renderer does before drawing: works out the bounds once, then culls against them. */
function cullingSphere(mesh: THREE.InstancedMesh): THREE.Sphere {
  if (mesh.boundingSphere === null) mesh.computeBoundingSphere();
  return mesh.boundingSphere as THREE.Sphere;
}

function positions(mesh: THREE.InstancedMesh): THREE.Vector3[] {
  const m = new THREE.Matrix4();
  return Array.from({ length: mesh.count }, (_, i) => {
    mesh.getMatrixAt(i, m);
    return new THREE.Vector3().setFromMatrixPosition(m);
  });
}

describe("vehicle playback", () => {
  // Site entrance in 3D drew no vehicles: the bounds were taken on the first frame, when no truck
  // had arrived, and every later frame was culled against that empty sphere.
  it("keeps every vehicle inside the bounds the renderer culls with as the run plays", () => {
    if (!log) throw new Error("site entrance has no vehicle track");
    const mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(VEHICLE.length, VEHICLE.high, VEHICLE.wide),
      new THREE.MeshBasicMaterial(),
      widest(log),
    );
    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 2000);
    camera.position.set(0, 150, 150);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    let seen = 0;
    for (const tMs of [0, 30_000, 60_000, 120_000, 240_000]) {
      placeAgents(mesh, log, tMs, world, { y: VEHICLE.high / 2, heading: true });
      const sphere = cullingSphere(mesh);
      for (const p of positions(mesh)) {
        seen++;
        expect(p.y - VEHICLE.high / 2, `t=${tMs}`).toBeGreaterThanOrEqual(0);
        expect(sphere.containsPoint(p), `t=${tMs}: (${p.x}, ${p.z}) outside the bounds`).toBe(true);
        expect(Math.abs(p.x)).toBeLessThan(doc.layout.width / 2 + 1);
        expect(Math.abs(p.z)).toBeLessThan(doc.layout.depth / 2 + 1);
      }
      if (mesh.count > 0) expect(frustum.intersectsObject(mesh), `t=${tMs}`).toBe(true);
    }
    expect(seen).toBeGreaterThan(10);
  });
});
