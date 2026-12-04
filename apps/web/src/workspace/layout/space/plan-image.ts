import { useEffect, useState } from "react";
import * as THREE from "three";
import { source } from "../../../data/source.ts";

/**
 * Floor-plan pictures for Layout and 3D: an image as it is, a PDF page rendered by pdf.js at
 * twice its point size. Each asset and page loads once per session; `units` is the picture's
 * size in its own units (pixels, or PDF points), which `metresPerUnit` scales onto the floor.
 */

export type PlanPicture =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | {
      readonly kind: "ready";
      readonly texture: THREE.Texture;
      readonly units: { readonly w: number; readonly h: number };
    };

type Ready = Extract<PlanPicture, { kind: "ready" }>;

const cache = new Map<string, Promise<Ready>>();
/** PDF pages render at this many pixels per point. */
const PDF_SCALE = 2;

function bytesOf(base64: string): Uint8Array {
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function imagePicture(mediaType: string, base64: string): Promise<Ready> {
  const img = new Image();
  img.src = `data:${mediaType};base64,${base64}`;
  await img.decode();
  const texture = new THREE.Texture(img);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return { kind: "ready", texture, units: { w: img.naturalWidth, h: img.naturalHeight } };
}

async function pdfPicture(base64: string, page: number): Promise<Ready> {
  const pdfjs = await import("pdfjs-dist");
  const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdfjs.getDocument({ data: bytesOf(base64) }).promise;
  const p = await doc.getPage(Math.min(page, doc.numPages));
  const points = p.getViewport({ scale: 1 });
  const viewport = p.getViewport({ scale: PDF_SCALE });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await p.render({ canvas, viewport }).promise;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { kind: "ready", texture, units: { w: points.width, h: points.height } };
}

function load(asset: string, page: number | undefined): Promise<Ready> {
  const key = `${asset}#${page ?? 0}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const plans = source.floorPlans;
  const loading = plans
    ? plans
        .image(asset)
        .then((r) =>
          r.mediaType === "application/pdf"
            ? pdfPicture(r.base64, page ?? 1)
            : imagePicture(r.mediaType, r.base64),
        )
    : Promise.reject(new Error("offline"));
  // A failed load is tried again next time it is asked for.
  loading.catch(() => cache.delete(key));
  cache.set(key, loading);
  return loading;
}

/** The picture of one plan, loading it on first use. */
export function usePlanPicture(asset: string, page: number | undefined): PlanPicture {
  const [picture, setPicture] = useState<PlanPicture>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    setPicture({ kind: "loading" });
    load(asset, page).then(
      (ready) => live && setPicture(ready),
      (err: unknown) =>
        live &&
        setPicture({ kind: "failed", message: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      live = false;
    };
  }, [asset, page]);
  return picture;
}
