import { createHash } from "node:crypto";
import {
  canonicalJson,
  Layout,
  MetricRef,
  ParameterPatch,
  Project,
  ReplicationRecord,
  RunSettings,
  ScenarioRef,
  Seed,
} from "@torvel/contracts";
import type { EngineModel } from "@torvel/engine";
import { z } from "zod";
import type { ArmSource } from "../plan.ts";

/**
 * The remote worker protocol: JSON over HTTP, every request and reply signed (auth.ts). A
 * coordinator sends the model document an arm was compiled from (never code, never a compiled
 * model); the worker compiles it with its own compiler, checks it got the same engine model
 * (fingerprint), runs the replication and returns its record.
 */
export const PROTOCOL_VERSION = 1;

/** The largest request a worker reads; a bigger body is refused before it is parsed. */
export const MAX_REQUEST_BYTES = 32 * 1024 * 1024;

export const PATHS = { hello: "/v1/hello", run: "/v1/run" } as const;

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);

export const Hello = z
  .object({
    protocol: z.literal(PROTOCOL_VERSION),
    /** The build the worker runs (a commit id, or "unknown" from a tree without git). */
    build: z.string().min(1).max(80),
    /** Replications the worker runs at once. */
    concurrency: z.number().int().min(1).max(1024),
  })
  .strict();
export type Hello = z.infer<typeof Hello>;

export const WireArmSource = z
  .object({
    project: Project,
    layout: Layout.nullable(),
    settings: RunSettings,
    arm: z
      .object({
        id: ScenarioRef,
        scenario: ScenarioRef,
        patches: z.array(ParameterPatch).readonly(),
        label: z.string(),
      })
      .strict(),
  })
  .strict();

export const RunRequest = z
  .object({
    /** sha256 of the canonical JSON of `source`; the worker caches compiled arms by it. */
    sourceKey: Sha256,
    /** Sent the first time a worker sees this arm, and again when it answers `need_source`. */
    source: WireArmSource.nullable(),
    /** sha256 of the engine model the coordinator compiled; the worker's must match. */
    fingerprint: Sha256,
    task: z
      .object({
        arm: ScenarioRef,
        replication: z.number().int().nonnegative(),
        seed: Seed,
        horizon: z.number().int().positive(),
        warmup: z.number().int().nonnegative(),
        metrics: z.array(z.object({ key: z.string(), ref: MetricRef }).strict()),
        wipBuckets: z.number().int().positive().nullable(),
      })
      .strict(),
  })
  .strict();
export type RunRequest = z.infer<typeof RunRequest>;

export const RunReply = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("record"), record: ReplicationRecord }).strict(),
  /** The worker no longer holds (or never held) the arm: send the request again with source. */
  z.object({ kind: z.literal("need_source") }).strict(),
]);
export type RunReply = z.infer<typeof RunReply>;

export const sha256 = (text: string | Buffer): string =>
  createHash("sha256").update(text).digest("hex");

export function sourceKey(source: ArmSource): string {
  return sha256(canonicalJson(source));
}

/**
 * Identifies a compiled engine model. Equal fingerprints on both machines mean both compilers
 * produced the same model; `Infinity` (unbounded capacity) is the only non-JSON number in it.
 */
export function modelFingerprint(model: EngineModel): string {
  return sha256(
    JSON.stringify(model, (_key, v: unknown) =>
      typeof v === "number" && !Number.isFinite(v) ? String(v) : v,
    ),
  );
}
