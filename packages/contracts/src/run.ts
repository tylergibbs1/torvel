import { z } from "zod";
import { ScenarioRef } from "./ids.ts";
import { Duration, PositiveDuration } from "./units.ts";

export const RNG_ALGORITHM = "pcg32-v1";

export const Seed = z.number().int().min(0).max(0xffff_ffff);
export type Seed = z.infer<typeof Seed>;

/**
 * `sequential`: replication i uses `(baseSeed + i) mod 2^32`.
 * `explicit`: one seed per replication, in order.
 * Scenarios run with the same seed list share seeds per object and purpose,
 * but draws stay aligned only while the scenarios behave identically.
 */
export const SeedPolicy = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("sequential"), baseSeed: Seed }).strict(),
  z.object({ kind: z.literal("explicit"), seeds: z.array(Seed).min(1) }).strict(),
]);
export type SeedPolicy = z.infer<typeof SeedPolicy>;

export const TraceSettings = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("off") }).strict(),
  z
    .object({ kind: z.literal("bounded"), maxEntries: z.number().int().min(1).max(1_000_000) })
    .strict(),
]);
export type TraceSettings = z.infer<typeof TraceSettings>;

/** Events with time strictly less than `horizon` are processed; statistics cover `[warmup, horizon)`. */
export const RunSettings = z
  .object({
    horizon: PositiveDuration,
    warmup: Duration.default({ value: 0, unit: "s" }),
    replications: z.number().int().min(1).max(10_000).default(1),
    seedPolicy: SeedPolicy.default({ kind: "sequential", baseSeed: 1 }),
    trace: TraceSettings.default({ kind: "off" }),
  })
  .strict()
  .refine((s) => s.seedPolicy.kind !== "explicit" || s.seedPolicy.seeds.length === s.replications, {
    message: "explicit seeds must list one seed per replication",
    path: ["seedPolicy", "seeds"],
  });
export type RunSettings = z.infer<typeof RunSettings>;

export const RunStatus = z.enum(["queued", "running", "completed", "cancelled", "failed"]);
export type RunStatus = z.infer<typeof RunStatus>;

export const MetricKind = z.enum([
  "count",
  "rate",
  "timeWeighted",
  "perEntity",
  "ratio",
  "duration",
]);

export const MetricDefinition = z
  .object({
    id: z.string(),
    label: z.string(),
    kind: MetricKind,
    unit: z.string(),
    definition: z.string(),
  })
  .strict();
export type MetricDefinition = z.infer<typeof MetricDefinition>;

export const RunManifest = z
  .object({
    manifestVersion: z.literal(1),
    projectSchemaVersion: z.number().int(),
    engineVersion: z.string(),
    rngAlgorithm: z.literal(RNG_ALGORITHM),
    tickMs: z.literal(1),
    modelHash: z.string().regex(/^[0-9a-f]{64}$/),
    scenario: ScenarioRef,
    settings: RunSettings,
    seeds: z.array(Seed).min(1),
    status: RunStatus,
    metricDefinitions: z.array(MetricDefinition),
  })
  .strict();
export type RunManifest = z.infer<typeof RunManifest>;
