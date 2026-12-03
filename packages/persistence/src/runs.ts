import { randomBytes } from "node:crypto";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { UnbuiltError } from "@unbuilt/contracts";
import { z } from "zod";
import { writeFilesAtomic } from "./atomic-write.ts";
import { serializeDocument } from "./document.ts";
import { isNotFound, readJsonFile } from "./json-file.ts";
import { RUNS_DIR } from "./project-dir.ts";

/** UTC creation time to the millisecond (yyyyMMddHHmmssSSS), then a random suffix. */
const STAMP = "[0-9]{17}_[0-9a-f]{6}";

export const RunId = z
  .string()
  .regex(new RegExp(`^run_${STAMP}$`), "Run ids look like run_20260102030405123_a1b2c3")
  .brand<"RunId">();
export type RunId = z.infer<typeof RunId>;

export const ExperimentId = z
  .string()
  .regex(new RegExp(`^exp_${STAMP}$`), "Experiment ids look like exp_20260102030405123_a1b2c3")
  .brand<"ExperimentId">();
export type ExperimentId = z.infer<typeof ExperimentId>;

/** A stored result: a simulation run or an experiment. */
export const ResultId = z.union([RunId, ExperimentId]);
export type ResultId = z.infer<typeof ResultId>;

let lastStampMs = 0;

/**
 * Creation stamp, strictly increasing within the process (a second id in the
 * same millisecond takes the next one), so id order is creation order and
 * retention always prunes the oldest.
 */
function stamp(now: Date): string {
  lastStampMs = Math.max(now.getTime(), lastStampMs + 1);
  return new Date(lastStampMs).toISOString().replace(/[-:T.Z]/g, "");
}
const suffix = () => randomBytes(3).toString("hex");

export function newRunId(now = new Date()): RunId {
  return RunId.parse(`run_${stamp(now)}_${suffix()}`);
}

export function newExperimentId(now = new Date()): ExperimentId {
  return ExperimentId.parse(`exp_${stamp(now)}_${suffix()}`);
}

export const isRunId = (id: ResultId): id is RunId => id.startsWith("run_");

/** Creation time encoded in a result id, as an ISO timestamp. */
export function resultCreatedAt(id: ResultId): string {
  const s = id.slice(4, 21);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}:${s.slice(12, 14)}.${s.slice(14, 17)}Z`;
}

/** Bounds for `runs/`: how many results to keep (oldest pruned first) and their size. */
export const ResultRetention = z
  .object({
    maxResults: z.number().int().min(1).max(10_000),
    maxSummaryBytes: z
      .number()
      .int()
      .min(1)
      .max(256 * 1024 * 1024),
  })
  .strict();
export type ResultRetention = z.infer<typeof ResultRetention>;

export const DEFAULT_RESULT_RETENTION: ResultRetention = {
  maxResults: 50,
  maxSummaryBytes: 8 * 1024 * 1024,
};

export interface StoredResult<M, S> {
  readonly id: ResultId;
  readonly manifest: M;
  readonly summary: S;
}

/**
 * Stores `runs/<id>/manifest.json` and `summary.json`, then prunes the oldest
 * results beyond `maxResults`. Oversized summaries are refused.
 */
export async function saveResult(
  projectDir: string,
  result: StoredResult<unknown, unknown>,
  retention: ResultRetention = DEFAULT_RESULT_RETENTION,
): Promise<void> {
  const summary = serializeDocument(result.summary);
  if (Buffer.byteLength(summary) > retention.maxSummaryBytes) {
    throw new UnbuiltError(
      "too_large",
      `Result summary exceeds ${retention.maxSummaryBytes} bytes; reduce replications or detail`,
    );
  }
  const dir = join(projectDir, RUNS_DIR, result.id);
  await mkdir(dir, { recursive: true });
  await writeFilesAtomic(dir, [
    { name: "summary.json", data: summary },
    { name: "manifest.json", data: serializeDocument(result.manifest) },
  ]);
  const all = await listResultIds(projectDir);
  for (const old of all.slice(0, Math.max(0, all.length - retention.maxResults))) {
    await rm(join(projectDir, RUNS_DIR, old), { recursive: true, force: true });
  }
}

/** Stored result ids (runs and experiments), oldest first. */
export async function listResultIds(projectDir: string): Promise<ResultId[]> {
  const entries = await readdir(join(projectDir, RUNS_DIR), { withFileTypes: true }).catch(
    (err: unknown) => {
      if (isNotFound(err)) return [];
      throw err;
    },
  );
  return entries
    .filter((e) => e.isDirectory())
    .flatMap((e) => {
      const id = ResultId.safeParse(e.name);
      return id.success ? [id.data] : [];
    })
    .sort((a, b) => a.slice(4).localeCompare(b.slice(4)));
}

export async function loadResult<M, S>(
  projectDir: string,
  id: ResultId,
  schemas: { readonly manifest: z.ZodType<M>; readonly summary: z.ZodType<S> },
): Promise<StoredResult<M, S>> {
  const dir = join(projectDir, RUNS_DIR, id);
  const rawManifest = await readJsonFile(join(dir, "manifest.json"));
  const rawSummary = await readJsonFile(join(dir, "summary.json"));
  if (rawManifest === null || rawSummary === null) {
    throw new UnbuiltError("not_found", `No stored result ${id}`);
  }
  const manifest = schemas.manifest.safeParse(rawManifest);
  const summary = schemas.summary.safeParse(rawSummary);
  if (!manifest.success || !summary.success) {
    throw new UnbuiltError("malformed_file", `Stored result ${id} is damaged`);
  }
  return { id, manifest: manifest.data, summary: summary.data };
}

/** Only the manifest of a stored result (for listings). */
export async function loadResultManifest<M>(
  projectDir: string,
  id: ResultId,
  schema: z.ZodType<M>,
): Promise<M> {
  const file = join(projectDir, RUNS_DIR, id, "manifest.json");
  const raw = await readJsonFile(file);
  if (raw === null) throw new UnbuiltError("not_found", `No stored result ${id}`);
  const manifest = schema.safeParse(raw);
  if (!manifest.success) throw new UnbuiltError("malformed_file", `${file} is damaged`);
  return manifest.data;
}
