import { TorvelError } from "@torvel/contracts";
import { z } from "zod";
import { WorkspaceRunStatus, WorkspaceView } from "./workspace.ts";

/**
 * What `view.capture` asks the open window for and what it sends back. The window renders its
 * own canvas (never the screen), so a capture shows Torvel and nothing else.
 */

/** Largest image a window may send, decoded; Claude reads up to about 5 MB per image. */
export const VIEW_IMAGE_MAX_BYTES = 1_000_000;
const MAX_BASE64 = Math.ceil(VIEW_IMAGE_MAX_BYTES / 3) * 4;

const Fraction = z.number().min(0).max(1);
const Extent = z.number().gt(0).max(1);

export const ViewFocus = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("objects"),
      ids: z.array(z.string().min(1).max(128)).min(1).max(100).describe("Object ids to frame."),
    })
    .strict(),
  z
    .object({
      kind: z.literal("region"),
      x: Fraction.describe("Left edge, as a fraction of the view's width."),
      y: Fraction.describe("Top edge, as a fraction of the view's height."),
      width: Extent,
      height: Extent,
    })
    .strict()
    .refine((r) => r.x + r.width <= 1 && r.y + r.height <= 1, {
      message: "the region must lie inside the view: x + width and y + height at most 1",
    }),
]);
export type ViewFocus = z.infer<typeof ViewFocus>;

export const ViewCaptureRequest = z
  .object({
    maxWidth: z.number().int().min(256).max(2048),
    format: z.enum(["png", "webp"]),
    focus: ViewFocus.nullable(),
  })
  .strict();
export type ViewCaptureRequest = z.infer<typeof ViewCaptureRequest>;

const Size = z.number().int().min(1).max(4096);

export const ViewImage = z
  .object({
    mimeType: z.enum(["image/png", "image/webp"]),
    data: z.base64().max(MAX_BASE64, `images are capped at ${VIEW_IMAGE_MAX_BYTES} bytes`),
    width: Size,
    height: Size,
  })
  .strict();
export type ViewImage = z.infer<typeof ViewImage>;

const Vec3 = z.object({ x: z.number(), y: z.number(), z: z.number() }).strict();

/** Where the view looks from: the flowchart's pan and zoom, or the scene camera. */
export const ViewCamera = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("flowchart"), x: z.number(), y: z.number(), zoom: z.number() })
    .strict(),
  z
    .object({
      kind: z.literal("perspective"),
      position: Vec3,
      target: Vec3.nullable(),
      fov: z.number(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("orthographic"),
      position: Vec3,
      target: Vec3.nullable(),
      zoom: z.number(),
    })
    .strict(),
]);

export type ViewCamera = z.infer<typeof ViewCamera>;

const Ids = z.array(z.string().max(128)).max(2000);

/** What the window says about the picture: ids only; the session adds names. */
export const WindowCaption = z
  .object({
    view: WorkspaceView,
    camera: ViewCamera.nullable(),
    selection: Ids,
    run: z
      .object({ status: WorkspaceRunStatus, time: z.number().nonnegative().nullable() })
      .strict(),
    visible: Ids.describe("Objects at least partly inside the picture."),
  })
  .strict();
export type WindowCaption = z.infer<typeof WindowCaption>;

/** The window's answer to one capture request. */
export const ViewCaptureResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), image: ViewImage, caption: WindowCaption }).strict(),
  z.object({ ok: z.literal(false), message: z.string().max(500) }).strict(),
]);
export type ViewCaptureResult = z.infer<typeof ViewCaptureResult>;

type Shot = Extract<ViewCaptureResult, { ok: true }>;

interface Waiting {
  readonly settle: (result: ViewCaptureResult | "timeout") => void;
}

/**
 * Capture requests parked until a window answers. Windows attach while they are connected;
 * with none attached a request fails at once instead of waiting for nobody.
 */
export class ViewCaptures {
  private viewers = 0;
  private next = 0;
  private readonly waiting = new Map<string, Waiting>();
  private readonly timeoutMs: number;
  private readonly announce: (requestId: string, request: ViewCaptureRequest) => void;

  constructor(
    timeoutMs: number,
    announce: (requestId: string, request: ViewCaptureRequest) => void,
  ) {
    this.timeoutMs = timeoutMs;
    this.announce = announce;
  }

  /** A window that can render is connected; call the returned function when it goes. */
  attach(): () => void {
    this.viewers++;
    let attached = true;
    return () => {
      if (!attached) return;
      attached = false;
      this.viewers--;
    };
  }

  get open(): boolean {
    return this.viewers > 0;
  }

  /**
   * The first window's picture. Fails with `no_view` when no window is attached, or it does not
   * answer or cannot render; `why` says why there is no window, `alternative` is a text view.
   */
  request(
    request: ViewCaptureRequest,
    why: () => string,
    alternative: () => string,
  ): Promise<Shot> {
    if (!this.open) return Promise.reject(new TorvelError("no_view", `${why()} ${alternative()}`));
    const requestId = `view_${++this.next}`;
    const result = new Promise<Shot>((resolve, reject) => {
      const timer = setTimeout(() => settle("timeout"), this.timeoutMs);
      const settle = (r: ViewCaptureResult | "timeout") => {
        clearTimeout(timer);
        this.waiting.delete(requestId);
        if (r === "timeout") {
          const seconds = Math.round(this.timeoutMs / 100) / 10;
          reject(
            new TorvelError(
              "no_view",
              `The Torvel window did not render the view within ${seconds} s. ${alternative()}`,
            ),
          );
        } else if (!r.ok) {
          reject(
            new TorvelError(
              "no_view",
              `The Torvel window could not render the view: ${r.message} ${alternative()}`,
            ),
          );
        } else resolve(r);
      };
      this.waiting.set(requestId, { settle });
    });
    this.announce(requestId, request);
    return result;
  }

  /** A window's answer; the first one wins, later ones find nothing waiting. */
  reply(requestId: string, result: ViewCaptureResult): void {
    const w = this.waiting.get(requestId);
    if (!w)
      throw new TorvelError(
        "not_found",
        `No capture ${requestId} is waiting (answered or timed out).`,
      );
    w.settle(result);
  }

  expireAll(): void {
    for (const w of [...this.waiting.values()]) w.settle("timeout");
  }
}
