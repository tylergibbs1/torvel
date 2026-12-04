import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import {
  GROUND_LEVEL,
  LevelId,
  scaleUnderlay,
  spanOf,
  TorvelError,
  Underlay,
  UnderlayAsset,
  UnderlayScale,
} from "@torvel/contracts";
import { MAX_ASSET_BYTES, parseAssetPath, readAsset, writeAsset } from "@torvel/persistence";
import { z } from "zod";
import { type CommandContext, defineCommand, defineEdit, needsProject } from "../command.ts";
import { SemanticDiff } from "../diff.ts";
import { applyEdits } from "../ops.ts";
import type { Session } from "../session.ts";
import { currentFiles } from "./shared.ts";

/**
 * Floor-plan underlays: an image or a PDF page kept in the project's `assets/underlays/`,
 * drawn under one level and scaled from two points and a known distance.
 */

const TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
} as const;
type Extension = keyof typeof TYPES;
const isExtension = (e: string): e is Extension => Object.hasOwn(TYPES, e);

const Base64 = z
  .string()
  .max(Math.ceil(MAX_ASSET_BYTES / 3) * 4)
  .regex(/^[A-Za-z0-9+/]*={0,2}$/, "Not base64");

/** Where a plan comes from: a file the caller can read, or its bytes (the app's file picker). */
const PlanSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("file"), path: z.string().min(1) }).strict(),
  z
    .object({
      kind: z.literal("bytes"),
      name: z.string().min(1).max(200).describe("The file's name, with its extension."),
      base64: Base64,
    })
    .strict(),
]);

const levelKey = (level: LevelId | undefined) => level ?? GROUND_LEVEL;

/** The saved project's folder, where plans are kept. */
function savedDir(session: Session): string {
  const dir = session.requireDoc().dir;
  if (dir === null)
    throw new TorvelError(
      "invalid_input",
      "Save the project first (project.save): a floor plan is kept in the project's folder.",
    );
  return dir;
}

function levelOf(session: Session, level: LevelId | undefined): void {
  const levels = currentFiles(session).layout.levels;
  if (level !== undefined && !levels.some((l) => l.id === level))
    throw new TorvelError(
      "not_found",
      `No level "${level}" in the layout. Add it with model.apply set_markup first.`,
    );
}

function underlayOf(session: Session, level: LevelId | undefined): Underlay {
  const u = currentFiles(session).layout.underlays.find((x) => x.level === level);
  if (!u)
    throw new TorvelError(
      "not_found",
      `The ${level === undefined ? "ground floor" : `level "${level}"`} has no floor plan. Import one with layout.import_underlay.`,
    );
  return u;
}

/** A safe asset name from a file name: lowercase letters, digits, "_" and "-". */
function assetName(level: LevelId | undefined, name: string): { path: string; ext: Extension } {
  const ext = extname(name).toLowerCase();
  if (!isExtension(ext))
    throw new TorvelError(
      "invalid_input",
      `A floor plan is a PNG, JPEG or WebP image or a PDF; ${name} is not.`,
    );
  const stem =
    basename(name, extname(name))
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "plan";
  return { path: `underlays/${levelKey(level)}-${stem}${ext}`, ext };
}

const Edited = z
  .object({ revision: z.number().int(), diff: SemanticDiff, underlay: Underlay })
  .strict();

function commitUnderlay(ctx: CommandContext, underlay: Underlay) {
  const next = applyEdits(currentFiles(ctx.session), [
    { op: "set_markup", item: { kind: "underlay", underlay } },
  ]);
  const { revision, diff } = ctx.commit(next);
  return { revision, diff, underlay };
}

export const layoutImportUnderlay = defineEdit({
  name: "layout.import_underlay",
  title: "Import floor plan",
  use: "Use to put a floor plan (an image or a PDF page) under a level of the Layout, to draw aisles and walls over it.",
  description:
    'Copies the plan into the saved project\'s assets/underlays/ and draws it under the level (left out: the ground floor), replacing that level\'s plan. Its top-left corner goes at (x, y) metres; metresPerUnit is the size of one image pixel or PDF point. Give scale (two points in image pixels or PDF points and the distance between them) instead to set it from a known dimension. source is {kind: "file", path} or {kind: "bytes", name, base64}. The project must have been saved (project.save), since the plan is kept in its folder.',
  destructive: true,
  ui: { label: "Import Floor Plan", icon: "floor-plan" },
  input: {
    source: PlanSource,
    level: LevelId.optional(),
    page: z.number().int().min(1).max(10_000).optional().describe("PDF page, from 1 (default 1)."),
    x: z.number().finite().default(0),
    y: z.number().finite().default(0),
    metresPerUnit: z.number().finite().positive().max(1000).default(0.05),
    scale: UnderlayScale.optional().describe(
      "Two points in image units and the real distance between them, metres.",
    ),
    opacity: z.number().min(0).max(1).default(0.5),
  },
  output: Edited,
  examples: [
    {
      title: "A scanned plan where 400 pixels are 20 m",
      input: {
        expectedRevision: 3,
        source: { kind: "file", path: "./plans/ground.png" },
        scale: { from: { x: 100, y: 50 }, to: { x: 500, y: 50 }, metres: 20 },
      },
    },
    {
      title: "Page 2 of a PDF under the mezzanine",
      input: {
        expectedRevision: 3,
        source: { kind: "file", path: "./plans/building.pdf" },
        level: "mezzanine",
        page: 2,
        metresPerUnit: 0.0353,
      },
    },
  ],
  handler: async (input, ctx) => {
    const { session, actor } = ctx;
    const dir = savedDir(session);
    levelOf(session, input.level);
    const src = input.source;
    const name = src.kind === "file" ? basename(src.path) : src.name;
    const { path, ext } = assetName(input.level, name);
    const bytes =
      src.kind === "file"
        ? await readFile(session.resolvePath(actor, src.path)).catch(() => {
            throw new TorvelError("not_found", `Cannot read ${src.path}`);
          })
        : Buffer.from(src.base64, "base64");
    await writeAsset(dir, parseAssetPath(path), bytes);
    const s = input.scale;
    const metresPerUnit = s ? s.metres / spanOf(s.from, s.to) : input.metresPerUnit;
    const underlay = Underlay.parse({
      ...(input.level === undefined ? {} : { level: input.level }),
      asset: path,
      ...(ext === ".pdf" ? { page: input.page ?? 1 } : {}),
      x: input.x,
      y: input.y,
      metresPerUnit,
      opacity: input.opacity,
    });
    return commitUnderlay(ctx, underlay);
  },
});

export const layoutScaleUnderlay = defineEdit({
  name: "layout.scale_underlay",
  title: "Scale floor plan",
  use: "Use to set a floor plan's scale from a dimension on it: two points on the drawn plan and the real distance between them.",
  description:
    "from and to are floor metres where the plan is drawn now (for instance the two ends of a dimension line as they appear on Layout); the plan is rescaled about from so they lie metres apart.",
  destructive: true,
  ui: { label: "Scale Floor Plan", icon: "fit" },
  input: { level: LevelId.optional(), scale: UnderlayScale },
  output: Edited,
  examples: [
    {
      title: "A 30 m wall drawn 12 m long",
      input: {
        expectedRevision: 4,
        scale: { from: { x: 2, y: 3 }, to: { x: 14, y: 3 }, metres: 30 },
      },
    },
  ],
  handler: (input, ctx) =>
    commitUnderlay(ctx, scaleUnderlay(underlayOf(ctx.session, input.level), input.scale)),
});

export const layoutUnderlayImage = defineCommand({
  name: "layout.underlay_image",
  title: "Floor plan image",
  use: "Use to load a floor plan file for drawing it.",
  description:
    "The bytes of a floor plan in the project's assets (base64) and their media type, for the app to draw under Layout and 3D.",
  scope: "read",
  actors: ["gui"],
  enabled: needsProject,
  ui: { label: "Floor Plan Image", icon: "floor-plan" },
  input: { asset: UnderlayAsset },
  output: z
    .object({
      asset: z.string(),
      mediaType: z.enum(["image/png", "image/jpeg", "image/webp", "application/pdf"]),
      base64: z.string(),
    })
    .strict(),
  examples: [{ title: "The ground floor's plan", input: { asset: "underlays/ground-plan.png" } }],
  handler: async (input, { session }) => {
    const ext = extname(input.asset).toLowerCase();
    if (!isExtension(ext)) throw new TorvelError("invalid_input", `${input.asset} is not a plan`);
    const bytes = await readAsset(savedDir(session), parseAssetPath(input.asset));
    return { asset: input.asset, mediaType: TYPES[ext], base64: bytes.toString("base64") };
  },
});

export const layoutStoreUnderlay = defineCommand({
  name: "layout.store_underlay",
  title: "Store floor plan",
  use: "Use to keep a floor plan file the user picked in the project's assets, before drawing it under a level.",
  description:
    "Writes the plan into assets/underlays/ of the saved project and returns its asset path, for a set_markup underlay. Changes no markup itself.",
  scope: "write",
  effects: { destructive: true, idempotent: true, openWorld: false },
  actors: ["gui"],
  enabled: needsProject,
  ui: { label: "Store Floor Plan", icon: "floor-plan" },
  input: { level: LevelId.optional(), name: z.string().min(1).max(200), base64: Base64 },
  output: z.object({ asset: UnderlayAsset }).strict(),
  examples: [{ title: "A picked PNG", input: { name: "plan.png", base64: "iVBORw0KGgo=" } }],
  handler: async (input, { session }) => {
    levelOf(session, input.level);
    const { path } = assetName(input.level, input.name);
    await writeAsset(savedDir(session), parseAssetPath(path), Buffer.from(input.base64, "base64"));
    return { asset: UnderlayAsset.parse(path) };
  },
});
