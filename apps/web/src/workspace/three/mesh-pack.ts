import { useEffect, useState, useSyncExternalStore } from "react";
import type { BufferGeometry, Mesh } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * The optional mesh pack: a few third-party industrial meshes (NVIDIA SimReady Assets, CC BY 4.0;
 * THIRD-PARTY-NOTICES.md) converted by tools/mesh-pack into `./assets/*.glb`. Each file is fetched
 * the first time the 3D view draws it. Without a file (a build that leaves the pack out, or a
 * failed fetch), the view draws the parametric shape instead.
 *
 * A mesh has two surface roles, as the converter wrote them: "body" and "shade" (tyres, bare
 * metal, dark trim). The view draws both in its own clay, so the pack carries no textures.
 */
export const PACK_MESHES = ["tote", "carton", "pallet", "forklift"] as const;
export type PackMesh = (typeof PACK_MESHES)[number];
export type PackShape = PackMesh | `${PackMesh}.shade`;

/** One mesh's geometry per role, in metres, base at y = 0. */
export interface PackGeometry {
  readonly body: BufferGeometry;
  readonly shade: BufferGeometry | null;
}

export type LoadedPack = Readonly<Partial<Record<PackMesh, PackGeometry>>>;

const files = import.meta.glob<string>("./assets/*.glb", {
  query: "?url",
  import: "default",
  eager: true,
});

/** The pack file's URL, or null when the build leaves it out. */
export function packUrl(name: PackMesh): string | null {
  return files[`./assets/${name}.glb`] ?? null;
}

/** Geometry for a part shape: a pack mesh's body or shade, or null while it is not loaded. */
export function packGeometry(pack: LoadedPack, shape: PackShape): BufferGeometry | null {
  const [name, role] = shape.split(".") as [PackMesh, "shade" | undefined];
  const g = pack[name];
  if (!g) return null;
  return role === "shade" ? g.shade : g.body;
}

const loads = new Map<PackMesh, Promise<PackGeometry | null>>();

async function load(name: PackMesh): Promise<PackGeometry | null> {
  const url = packUrl(name);
  if (url === null) return null;
  const res = await fetch(url);
  if (!res.ok) return null;
  return parsePackMesh(await res.arrayBuffer());
}

/** A pack GLB as one merged geometry per role (position and normal only). */
export async function parsePackMesh(glb: ArrayBuffer): Promise<PackGeometry | null> {
  const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
  const gltf = await new GLTFLoader().parseAsync(glb, "");
  const byRole: Record<"body" | "shade", BufferGeometry[]> = { body: [], shade: [] };
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const name = Array.isArray(mesh.material) ? "" : mesh.material.name;
    const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    for (const key of Object.keys(g.attributes))
      if (key !== "position" && key !== "normal") g.deleteAttribute(key);
    byRole[name === "shade" ? "shade" : "body"].push(g);
  });
  const merge = (gs: BufferGeometry[]) => (gs.length ? mergeGeometries(gs) : null);
  const body = merge(byRole.body);
  if (!body) return null;
  return { body, shade: merge(byRole.shade) };
}

let shown = false;
const shownListeners = new Set<() => void>();

/** Loads a pack mesh once; resolves to null when the pack has no such file or it fails to load. */
function loadPackMesh(name: PackMesh): Promise<PackGeometry | null> {
  let p = loads.get(name);
  if (!p) {
    p = load(name)
      .catch(() => null)
      .then((g) => {
        if (g && !shown) {
          shown = true;
          for (const l of shownListeners) l();
        }
        return g;
      });
    loads.set(name, p);
  }
  return p;
}

/** Whether any pack mesh has loaded (the view then owes its credit line). */
export function usePackShown(): boolean {
  return useSyncExternalStore(
    (l) => {
      shownListeners.add(l);
      return () => shownListeners.delete(l);
    },
    () => shown,
  );
}

/** The pack meshes in `names` that have loaded so far; re-renders as each one arrives. */
export function useMeshPack(names: readonly PackMesh[]): LoadedPack {
  const [pack, setPack] = useState<LoadedPack>({});
  const key = names.join(",");
  useEffect(() => {
    let live = true;
    for (const name of key.split(",") as PackMesh[])
      void loadPackMesh(name).then((g) => {
        if (live && g) setPack((p) => ({ ...p, [name]: g }));
      });
    return () => {
      live = false;
    };
  }, [key]);
  return pack;
}
