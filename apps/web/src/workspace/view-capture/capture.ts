import {
  VIEW_IMAGE_MAX_BYTES,
  type ViewCamera,
  type ViewCaptureRequest,
  type ViewCaptureResult,
} from "@torvel/commands/wire";
import type { FloorLayout, ModelDocument } from "../../data/types.ts";
import { useRun } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { publishedWorkspace } from "../../state/workspace-publish.ts";
import { CAPTURE_MARK } from "./mark.ts";
import { type Rect, rasterize } from "./rasterize.ts";
import { footprintRects, sceneCamera, sceneOf, scenePixels } from "./scene.ts";

/** Room around framed objects, in CSS pixels. */
const FRAME_PAD = 32;

function openPanel(view: string): HTMLElement {
  const mark = document.querySelector(`[${CAPTURE_MARK}="${view}"]`);
  const panel = mark?.closest<HTMLElement>('[role="tabpanel"]');
  if (!panel) throw new Error(`The ${view} tab is not on screen.`);
  return panel;
}

const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function union(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.width));
  const bottom = Math.max(...rects.map((r) => r.y + r.height));
  return { x, y, width: right - x, height: bottom - y };
}

/** Every object drawn in the panel with its client box: flowchart nodes, plan shapes, 3D models. */
function objectRects(panel: HTMLElement, layout: FloorLayout): Map<string, Rect[]> {
  const out = new Map<string, Rect[]>();
  const add = (id: string, r: Rect) => {
    if (r.width > 0 || r.height > 0) out.set(id, [...(out.get(id) ?? []), r]);
  };
  for (const el of panel.querySelectorAll<Element>(".react-flow__node[data-id], [data-object]")) {
    const id = el.getAttribute("data-id") ?? el.getAttribute("data-object");
    if (id) add(id, el.getBoundingClientRect());
  }
  for (const canvas of panel.querySelectorAll("canvas")) {
    const state = sceneOf(canvas);
    if (state) for (const [id, r] of footprintRects(state, layout)) add(id, r);
  }
  return out;
}

function camera(panel: HTMLElement, view: string): ViewCamera | null {
  const flow = panel.querySelector<HTMLElement>(".react-flow__viewport");
  if (flow) {
    const m = new DOMMatrixReadOnly(getComputedStyle(flow).transform);
    return {
      kind: "flowchart",
      x: Math.round(m.e),
      y: Math.round(m.f),
      zoom: Math.round(m.a * 1000) / 1000,
    };
  }
  const scenes = [...panel.querySelectorAll("canvas")].flatMap((c) => {
    const s = sceneOf(c);
    return s ? [sceneCamera(s)] : [];
  });
  // Split view shows the plan and the 3D scene; the tab says which camera the user is in.
  const wanted = view === "3d" ? "perspective" : "orthographic";
  return scenes.find((c) => c.kind === wanted) ?? scenes[0] ?? null;
}

/** The part of the panel to draw, in client pixels. */
function cropOf(
  panel: Rect,
  focus: ViewCaptureRequest["focus"],
  objects: Map<string, Rect[]>,
): Rect {
  if (focus === null) return panel;
  if (focus.kind === "region") {
    return {
      x: panel.x + focus.x * panel.width,
      y: panel.y + focus.y * panel.height,
      width: focus.width * panel.width,
      height: focus.height * panel.height,
    };
  }
  const framed = union(focus.ids.flatMap((id) => objects.get(id) ?? []));
  if (framed === null) return panel;
  const x = Math.max(panel.x, framed.x - FRAME_PAD);
  const y = Math.max(panel.y, framed.y - FRAME_PAD);
  const right = Math.min(panel.x + panel.width, framed.x + framed.width + FRAME_PAD);
  const bottom = Math.min(panel.y + panel.height, framed.y + framed.height + FRAME_PAD);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : panel;
}

function toBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("The view could not be encoded."))),
      type,
      0.9,
    ),
  );
}

async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/**
 * The open tab as the agent asked for it: drawn offscreen at a fixed size (the window is never
 * resized), shrunk until it fits the size cap, with a caption of what is in the picture.
 */
export async function captureView(
  request: ViewCaptureRequest,
  doc: ModelDocument,
): Promise<ViewCaptureResult> {
  const workspace = publishedWorkspace(useUi.getState(), useRun.getState().slow);
  const panel = openPanel(workspace.view);
  const box = panel.getBoundingClientRect();
  if (box.width < 1 || box.height < 1) throw new Error(`The ${workspace.view} tab has no size.`);
  const objects = objectRects(panel, doc.layout);
  const crop = cropOf(box, request.focus, objects);
  const visible = [...objects]
    .filter(([, rects]) => rects.some((r) => intersects(r, crop)))
    .map(([id]) => id);
  const local = { x: crop.x - box.x, y: crop.y - box.y, width: crop.width, height: crop.height };
  const type = request.format === "webp" ? "image/webp" : "image/png";
  let width = Math.max(1, Math.min(request.maxWidth, 4096, Math.round(crop.width * 2)));
  for (let attempt = 0; attempt < 6; attempt++) {
    const height = Math.max(1, Math.min(4096, Math.round((width * crop.height) / crop.width)));
    const canvas = await rasterize(panel, local, { width, height }, scenePixels);
    const blob = await toBlob(canvas, type);
    if (blob.size <= VIEW_IMAGE_MAX_BYTES) {
      return {
        ok: true,
        image: { mimeType: type, data: await base64(blob), width, height },
        caption: {
          view: workspace.view,
          camera: camera(panel, workspace.view),
          selection: [...workspace.selection],
          run: workspace.run,
          visible,
        },
      };
    }
    width = Math.max(1, Math.round(width * 0.7));
  }
  throw new Error("The view stays over the size cap even when small; try format webp.");
}
