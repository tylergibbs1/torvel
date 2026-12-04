import { TorvelError } from "@torvel/contracts";
import { z } from "zod";
import { defineCommand } from "../command.ts";
import type { Session } from "../session.ts";
import {
  ViewCamera,
  ViewCaptureResult,
  ViewFocus,
  ViewImage,
  type WindowCaption,
} from "../view.ts";
import { WorkspaceRunStatus, WorkspaceView } from "../workspace.ts";
import { kindLabel } from "./shared.ts";

const Named = z.object({ id: z.string(), name: z.string().nullable() }).strict();

const MAX_VISIBLE = 200;

const Caption = z
  .object({
    view: WorkspaceView.describe("The tab the picture shows."),
    camera: ViewCamera.nullable().describe(
      "Flowchart pan and zoom, or the scene camera; null for Results and Experiments.",
    ),
    selection: z.array(Named),
    run: z
      .object({
        status: WorkspaceRunStatus,
        time: z.number().nonnegative().nullable().describe("Model time in seconds."),
      })
      .strict(),
    visible: z
      .array(Named)
      .describe(
        `Objects in the picture, at most ${MAX_VISIBLE}; null names an id the model lacks.`,
      ),
    visibleTotal: z.number().int().nonnegative(),
  })
  .strict();

/** The open model in a few lines: what an agent without a window can read instead. */
const noWindow = (session: Session) =>
  session.host === "server"
    ? "No Torvel window is connected to this server, so there is no view to capture."
    : "This is a session of its own with no Torvel window, so there is no view to capture.";

function textView(session: Session): string {
  const doc = session.document;
  if (doc === null) return "No project is open.";
  const { name, model } = doc.files.project;
  const shown = model.objects.slice(0, 12).map((o) => `${o.name} (${kindLabel(o.kind)})`);
  const more =
    model.objects.length > shown.length ? `, and ${model.objects.length - shown.length} more` : "";
  const ws = session.workspace.workspace;
  const last =
    ws === null
      ? ""
      : ` The window last showed the ${ws.view} tab with ${ws.selection.length} selected.`;
  return `Text view: project "${name}", ${model.objects.length} objects: ${shown.join(", ")}${more}; ${model.connections.length} connections.${last}`;
}

function caption(c: WindowCaption, session: Session): z.input<typeof Caption> {
  const objects = session.document?.files.project.model.objects ?? [];
  const names = new Map(objects.map((o) => [o.id as string, o.name]));
  const named = (id: string) => ({ id, name: names.get(id) ?? null });
  return {
    view: c.view,
    camera: c.camera,
    selection: c.selection.map(named),
    run: c.run,
    visible: c.visible.slice(0, MAX_VISIBLE).map(named),
    visibleTotal: c.visible.length,
  };
}

export const viewCapture = defineCommand({
  name: "view.capture",
  title: "See the view",
  use: 'Use to see what the user sees: when they say "look at this", ask about the layout or a chart, or after an edit to check how it looks.',
  description:
    "A picture of the open Torvel window's current tab (Process, Layout, 3D, Experiments or Results) at its current camera, selection and run time, rendered by the app from its own canvas (never a screenshot of the screen), plus a caption: tab, camera, selection and the objects in the picture, by name. focus frames objects or crops a region. Fails with no_view when no window is open, with a text view of the model instead.",
  scope: "read",
  media: "image",
  ui: { label: "Capture View", icon: "frame-selection" },
  input: {
    maxWidth: z
      .number()
      .int()
      .min(256)
      .max(2048)
      .default(1024)
      .describe("Widest the image may be, in pixels."),
    format: z
      .enum(["png", "webp"])
      .default("png")
      .describe("webp is smaller; png suits every client."),
    focus: ViewFocus.optional().describe(
      "Frame these objects, or crop to a region given as fractions of the view.",
    ),
  },
  output: z.object({ image: ViewImage, caption: Caption }).strict(),
  examples: [
    { title: "What the user sees", input: {} },
    {
      title: "Two stations, small",
      input: { maxWidth: 512, focus: { kind: "objects", ids: ["proc_cutting", "q_buffer"] } },
    },
  ],
  handler: async (input, { session }) => {
    const focus = input.focus ?? null;
    if (focus?.kind === "objects") {
      const known = new Set(
        session.document?.files.project.model.objects.map((o) => o.id as string),
      );
      const missing = focus.ids.filter((id) => !known.has(id));
      if (missing.length > 0) {
        throw new TorvelError(
          "not_found",
          `The model has no object ${missing.join(", ")}. model.inspect lists the ids.`,
        );
      }
    }
    const shot = await session.views.request(
      { maxWidth: input.maxWidth, format: input.format, focus },
      () => noWindow(session),
      () => textView(session),
    );
    return { image: shot.image, caption: caption(shot.caption, session) };
  },
});

export const viewCaptureReply = defineCommand({
  name: "view.capture_reply",
  title: "Answer a view capture",
  use: "Use from the GUI to answer a view.capture_requested event with the rendered view.",
  description:
    "The window's picture (or why it could not render one) for a pending view.capture. GUI only; the first answer wins.",
  scope: "read",
  actors: ["gui"],
  ui: { label: "Answer View Capture", icon: "frame-selection" },
  input: { requestId: z.string().max(64), result: ViewCaptureResult },
  output: z.object({ requestId: z.string() }).strict(),
  examples: [
    {
      title: "Could not render",
      input: {
        requestId: "view_1",
        result: { ok: false, message: "The 3D view is still loading." },
      },
    },
  ],
  handler: (input, { session }) => {
    session.views.reply(input.requestId, input.result);
    return { requestId: input.requestId };
  },
});
